use crate::media::AudioOutputFormat;
use flacenc::bitsink::ByteSink;
use flacenc::component::{BitRepr, StreamInfo as FlacStreamInfo};
use flacenc::error::Verify;
use flacenc::source::{Fill, FrameBuf};
use oxideav_core::{
    CodecId, CodecParameters, Packet as OxidePacket, StreamInfo as OxideStreamInfo, TimeBase,
    WriteSeek,
};
use oxideav_mp4::{BrandPreset, Mp4MuxerOptions, TrackGapless};
use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Resampler};
use rusty_aac::{audio_specific_config_bytes, AacEncoder, AacEncoderConfig};
use rusty_mp3::{Mp3Encoder, Mp3EncoderConfig};
use rusty_vorbis::{VorbisEncoder, VorbisEncoderConfig};
use std::fs::File;
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use symphonia::core::audio::GenericAudioBufferRef;
use symphonia::core::codecs::audio::AudioDecoderOptions;
use symphonia::core::codecs::registry::CodecRegistry;
use symphonia::core::common::Tier;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia_opus::OpusDecoder;

pub const TARGET_SAMPLE_RATE: u32 = 48_000;
pub const TARGET_CHANNELS: usize = 2;
const RESAMPLER_CHUNK_IN: usize = 1024;
const FLAC_BLOCK_SIZE: usize = 4096;
const FLAC_BITS_PER_SAMPLE: usize = 16;

pub enum ExtractOutcome {
    Done(u64),
    Cancelled,
}

fn build_codec_registry() -> CodecRegistry {
    let mut registry = CodecRegistry::new();
    symphonia::default::register_enabled_codecs(&mut registry);
    registry.register_audio_decoder_at_tier::<OpusDecoder>(Tier::Fallback);
    registry
}

fn make_hint(path: &Path) -> Hint {
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
        hint.with_extension(&ext.to_ascii_lowercase());
    }
    hint
}

fn open_and_probe(path: &Path) -> Result<Box<dyn symphonia::core::formats::FormatReader>, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open file: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let hint = make_hint(path);
    symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|e| friendly_symphonia_error(&e))
}

fn select_audio_track(
    format: &dyn symphonia::core::formats::FormatReader,
) -> Option<&symphonia::core::formats::Track> {
    format.default_track(TrackType::Audio).or_else(|| {
        format
            .tracks()
            .iter()
            .find(|t| t.codec_params.as_ref().and_then(|p| p.audio()).is_some())
    })
}

fn track_duration_secs(track: &symphonia::core::formats::Track) -> Option<f64> {
    if let (Some(num_frames), Some(tb)) = (track.num_frames, track.time_base) {
        if num_frames > 0 {
            if let Ok(ts) = i64::try_from(num_frames) {
                if let Some(time) = tb.calc_time(ts.into()) {
                    let secs = time.as_secs_f64();
                    if secs.is_finite() && secs > 0.0 {
                        return Some(secs);
                    }
                }
            }
        }
    }
    if let (Some(duration), Some(tb)) = (track.duration, track.time_base) {
        if let Ok(ts) = i64::try_from(duration.get()) {
            if let Some(time) = tb.calc_time(ts.into()) {
                let secs = time.as_secs_f64();
                if secs.is_finite() && secs > 0.0 {
                    return Some(secs);
                }
            }
        }
    }
    // Fallback to codec sample_rate + num_frames if track.time_base was absent.
    let audio = track.codec_params.as_ref()?.audio()?;
    if let (Some(n_frames), Some(sr)) = (track.num_frames, audio.sample_rate) {
        if n_frames > 0 && sr > 0 {
            return Some(n_frames as f64 / sr as f64);
        }
    }
    None
}

fn friendly_symphonia_error(err: &SymphoniaError) -> String {
    match err {
        SymphoniaError::Unsupported(msg) => {
            let lower = msg.to_ascii_lowercase();
            if lower.contains("no audio") {
                "No audio track found in this file.".to_string()
            } else {
                format!("Unsupported media format or audio codec: {msg}")
            }
        }
        SymphoniaError::IoError(io) => format!("Read error: {io}"),
        SymphoniaError::DecodeError(msg) => format!("Audio decode error: {msg}"),
        SymphoniaError::LimitError(msg) => format!("Media limit exceeded: {msg}"),
        SymphoniaError::SeekError(kind) => format!("Seek error: {kind:?}"),
        SymphoniaError::ResetRequired => "Audio stream format changed unexpectedly.".to_string(),
        other => format!("Audio processing failed: {other}"),
    }
}

pub fn probe_duration_secs(path: &Path) -> Option<f64> {
    let format = open_and_probe(path).ok()?;
    let track = select_audio_track(format.as_ref())?;
    track_duration_secs(track)
}

fn decoded_to_interleaved_f32(buf: &GenericAudioBufferRef<'_>, out: &mut Vec<f32>) -> (u32, usize) {
    let spec = buf.spec();
    let sample_rate = spec.rate();
    let channels = spec.channels().count();
    out.clear();
    if channels == 0 || buf.is_empty() {
        return (sample_rate, channels);
    }
    buf.copy_to_vec_interleaved(out);
    (sample_rate, channels)
}

fn remix_to_stereo_interleaved(src: &[f32], src_channels: usize, out: &mut Vec<f32>) {
    out.clear();
    if src_channels == 0 || src.is_empty() {
        return;
    }
    let frames = src.len() / src_channels;
    out.reserve(frames * TARGET_CHANNELS);

    match src_channels {
        1 => {
            for &s in src {
                let v = sanitize(s);
                out.push(v);
                out.push(v);
            }
        }
        2 => {
            for &[left, right] in src.as_chunks::<2>().0 {
                out.push(sanitize(left));
                out.push(sanitize(right));
            }
        }
        6 => {
            // Standard 5.1 fold-down (FL, FR, C, LFE, SL/BL, SR/BR) normalized to avoid clipping.
            const C_GAIN: f32 = 0.707_106_77;
            const S_GAIN: f32 = 0.707_106_77;
            const NORM: f32 = 1.0 / (1.0 + C_GAIN + S_GAIN);
            for frame in src.as_chunks::<6>().0 {
                let fl = sanitize(frame[0]);
                let fr = sanitize(frame[1]);
                let c = sanitize(frame[2]);
                let sl = sanitize(frame[4]);
                let sr = sanitize(frame[5]);
                let l = ((fl + C_GAIN * c + S_GAIN * sl) * NORM).clamp(-1.0, 1.0);
                let r = ((fr + C_GAIN * c + S_GAIN * sr) * NORM).clamp(-1.0, 1.0);
                out.push(l);
                out.push(r);
            }
        }
        n => {
            let half = (n.div_ceil(2)) as f32;
            for frame in src.chunks_exact(n) {
                let mut l = 0.0f32;
                let mut r = 0.0f32;
                for (ch, &s) in frame.iter().enumerate() {
                    let v = sanitize(s);
                    if ch % 2 == 0 {
                        l += v;
                    } else {
                        r += v;
                    }
                }
                if n % 2 == 1 {
                    let last = sanitize(frame[n - 1]) * 0.5;
                    r += last;
                }
                out.push((l / half).clamp(-1.0, 1.0));
                out.push((r / half).clamp(-1.0, 1.0));
            }
        }
    }
}

#[inline]
fn sanitize(x: f32) -> f32 {
    if x.is_finite() {
        x
    } else {
        0.0
    }
}

#[inline]
fn f32_to_i16(x: f32) -> i16 {
    let clamped = sanitize(x).clamp(-1.0, 1.0);
    (clamped * 32_767.0).round() as i16
}

struct StereoResampler {
    in_rate: u32,
    fft: Option<Fft<f32>>,
    pending: Vec<f32>,
    skip_frames: usize,
    input_frames: u64,
    emitted_frames: u64,
    out_data: Vec<f32>,
    out_capacity_frames: usize,
}

impl StereoResampler {
    fn new(in_rate: u32) -> Result<Self, String> {
        let fft = if in_rate == TARGET_SAMPLE_RATE {
            None
        } else {
            let resampler = Fft::<f32>::new(
                in_rate as usize,
                TARGET_SAMPLE_RATE as usize,
                RESAMPLER_CHUNK_IN,
                TARGET_CHANNELS,
                FixedSync::Input,
            )
            .map_err(|e| format!("Failed to initialize audio resampler ({in_rate} Hz -> {TARGET_SAMPLE_RATE} Hz): {e}"))?;
            Some(resampler)
        };
        let out_capacity_frames = fft
            .as_ref()
            .map(|r| r.output_frames_max())
            .unwrap_or(0)
            .max(1);
        Ok(Self {
            in_rate,
            pending: Vec::new(),
            skip_frames: fft.as_ref().map_or(0, |r| r.output_delay()),
            input_frames: 0,
            emitted_frames: 0,
            fft,
            out_data: vec![0.0f32; out_capacity_frames * TARGET_CHANNELS],
            out_capacity_frames,
        })
    }

    fn push(
        &mut self,
        stereo_in: &[f32],
        mut emit: impl FnMut(&[f32]) -> Result<(), String>,
    ) -> Result<(), String> {
        if self.fft.is_none() {
            if !stereo_in.is_empty() {
                emit(stereo_in)?;
            }
            return Ok(());
        }

        self.input_frames += (stereo_in.len() / TARGET_CHANNELS) as u64;
        self.pending.extend_from_slice(stereo_in);
        self.process(false, emit)
    }

    fn flush(&mut self, emit: impl FnMut(&[f32]) -> Result<(), String>) -> Result<(), String> {
        self.process(true, emit)
    }

    fn process(
        &mut self,
        finishing: bool,
        mut emit: impl FnMut(&[f32]) -> Result<(), String>,
    ) -> Result<(), String> {
        let Some(resampler) = self.fft.as_mut() else {
            return Ok(());
        };
        // Count the whole stream, since FFT blocks can buffer part of a previous chunk.
        let target = (self.input_frames * u64::from(TARGET_SAMPLE_RATE)
            + u64::from(self.in_rate) / 2)
            / u64::from(self.in_rate);
        let chunk_in = resampler.input_frames_next();
        let chunk_samples = chunk_in * TARGET_CHANNELS;

        let mut consumed = 0usize;
        while self.pending.len() - consumed >= chunk_samples
            || (finishing && self.emitted_frames < target)
        {
            // Feed silence until the delayed tail has passed through the filter.
            if self.pending.len() - consumed < chunk_samples {
                self.pending.resize(consumed + chunk_samples, 0.0);
            }
            let slice = &self.pending[consumed..consumed + chunk_samples];
            let in_adapter = InterleavedSlice::new(slice, TARGET_CHANNELS, chunk_in)
                .map_err(|e| format!("Resampler input buffer error: {e}"))?;
            let out_frames = {
                let mut out_adapter = InterleavedSlice::new_mut(
                    &mut self.out_data,
                    TARGET_CHANNELS,
                    self.out_capacity_frames,
                )
                .map_err(|e| format!("Resampler output buffer error: {e}"))?;
                let (_, out_frames) = resampler
                    .process_into_buffer(&in_adapter, &mut out_adapter, None)
                    .map_err(|e| format!("Audio resampling failed: {e}"))?;
                out_frames
            };
            let skip = self.skip_frames.min(out_frames);
            self.skip_frames -= skip;
            let keep = (out_frames - skip).min((target - self.emitted_frames) as usize);
            if keep > 0 {
                emit(&self.out_data[skip * TARGET_CHANNELS..(skip + keep) * TARGET_CHANNELS])?;
                self.emitted_frames += keep as u64;
            }
            consumed += chunk_samples;
        }
        if consumed > 0 {
            self.pending.drain(..consumed);
        }
        Ok(())
    }
}

enum AudioSink {
    Wav(hound::WavWriter<BufWriter<File>>),
    Flac(FlacStreamingWriter),
    Mp3(Box<Mp3StreamingWriter>),
    Ogg(OggBufferingWriter),
    M4a(M4aStreamingWriter),
}

impl AudioSink {
    fn create(dest: &Path, format: AudioOutputFormat, bitrate_kbps: u32) -> Result<Self, String> {
        let safe_bitrate = bitrate_kbps.clamp(64, 320);
        match format {
            AudioOutputFormat::Wav => {
                let spec = hound::WavSpec {
                    channels: TARGET_CHANNELS as u16,
                    sample_rate: TARGET_SAMPLE_RATE,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                };
                let writer = hound::WavWriter::create(dest, spec)
                    .map_err(|e| format!("Failed to create WAV file: {e}"))?;
                Ok(Self::Wav(writer))
            }
            AudioOutputFormat::Flac => Ok(Self::Flac(FlacStreamingWriter::create(dest)?)),
            AudioOutputFormat::Mp3 => Ok(Self::Mp3(Box::new(Mp3StreamingWriter::create(
                dest,
                safe_bitrate,
            )?))),
            AudioOutputFormat::Ogg => {
                Ok(Self::Ogg(OggBufferingWriter::create(dest, safe_bitrate)?))
            }
            AudioOutputFormat::M4a => {
                Ok(Self::M4a(M4aStreamingWriter::create(dest, safe_bitrate)?))
            }
        }
    }

    fn push_stereo(&mut self, interleaved: &[f32]) -> Result<(), String> {
        if interleaved.is_empty() {
            return Ok(());
        }
        match self {
            Self::Wav(w) => {
                for &s in interleaved {
                    w.write_sample(f32_to_i16(s))
                        .map_err(|e| format!("Failed to write WAV sample: {e}"))?;
                }
                Ok(())
            }
            Self::Flac(w) => w.push_stereo(interleaved),
            Self::Mp3(w) => w.push_stereo(interleaved),
            Self::Ogg(w) => w.push_stereo(interleaved),
            Self::M4a(w) => w.push_stereo(interleaved),
        }
    }

    fn finish(self, cancel_flag: &AtomicBool) -> Result<bool, String> {
        match self {
            Self::Wav(w) => {
                w.finalize()
                    .map_err(|e| format!("Failed to finalize WAV file: {e}"))?;
                Ok(true)
            }
            Self::Flac(w) => {
                w.finish()?;
                Ok(true)
            }
            Self::Mp3(w) => {
                w.finish()?;
                Ok(true)
            }
            Self::Ogg(w) => w.finish(cancel_flag),
            Self::M4a(w) => {
                w.finish()?;
                Ok(true)
            }
        }
    }
}

struct FlacStreamingWriter {
    file: BufWriter<File>,
    config: flacenc::error::Verified<flacenc::config::Encoder>,
    stream_info: FlacStreamInfo,
    pending_i32: Vec<i32>,
    frame_number: usize,
    total_samples: u64,
}

impl FlacStreamingWriter {
    fn create(dest: &Path) -> Result<Self, String> {
        let mut file = BufWriter::new(
            File::create(dest).map_err(|e| format!("Failed to create FLAC file: {e}"))?,
        );
        let config = flacenc::config::Encoder::default()
            .into_verified()
            .map_err(|(_, e)| format!("FLAC encoder config error: {e}"))?;
        let mut stream_info = FlacStreamInfo::new(
            TARGET_SAMPLE_RATE as usize,
            TARGET_CHANNELS,
            FLAC_BITS_PER_SAMPLE,
        )
        .map_err(|e| format!("FLAC stream info error: {e}"))?;
        stream_info
            .set_block_sizes(FLAC_BLOCK_SIZE, FLAC_BLOCK_SIZE)
            .map_err(|e| format!("FLAC block size error: {e}"))?;

        // Write FLAC signature + last-metadata-block STREAMINFO header + 34-byte placeholder.
        file.write_all(b"fLaC")
            .and_then(|_| file.write_all(&[0x80, 0x00, 0x00, 0x22]))
            .and_then(|_| file.write_all(&[0u8; 34]))
            .map_err(|e| format!("Failed to write FLAC header: {e}"))?;

        Ok(Self {
            file,
            config,
            stream_info,
            pending_i32: Vec::with_capacity(FLAC_BLOCK_SIZE * TARGET_CHANNELS * 2),
            frame_number: 0,
            total_samples: 0,
        })
    }

    fn push_stereo(&mut self, interleaved: &[f32]) -> Result<(), String> {
        self.pending_i32
            .extend(interleaved.iter().map(|&s| i32::from(f32_to_i16(s))));
        let chunk_len = FLAC_BLOCK_SIZE * TARGET_CHANNELS;
        while self.pending_i32.len() >= chunk_len {
            let chunk: Vec<i32> = self.pending_i32.drain(..chunk_len).collect();
            self.encode_chunk(&chunk)?;
        }
        Ok(())
    }

    fn encode_chunk(&mut self, interleaved_i32: &[i32]) -> Result<(), String> {
        let frames = interleaved_i32.len() / TARGET_CHANNELS;
        if frames == 0 {
            return Ok(());
        }
        let mut fb = FrameBuf::with_size(TARGET_CHANNELS, frames)
            .map_err(|e| format!("FLAC frame buffer error: {e}"))?;
        fb.fill_interleaved(interleaved_i32)
            .map_err(|e| format!("FLAC fill error: {e}"))?;
        let frame = flacenc::encode_fixed_size_frame(
            &self.config,
            &fb,
            self.frame_number,
            &self.stream_info,
        )
        .map_err(|e| format!("FLAC encode error: {e}"))?;
        self.stream_info.update_frame_info(&frame);

        let mut sink = ByteSink::new();
        frame
            .write(&mut sink)
            .map_err(|e| format!("FLAC frame serialize error: {e}"))?;
        self.file
            .write_all(sink.as_slice())
            .map_err(|e| format!("Failed to write FLAC frame: {e}"))?;

        self.frame_number += 1;
        self.total_samples += frames as u64;
        Ok(())
    }

    fn finish(mut self) -> Result<(), String> {
        if !self.pending_i32.is_empty() {
            let rem = std::mem::take(&mut self.pending_i32);
            self.encode_chunk(&rem)?;
        }
        self.stream_info
            .set_block_sizes(FLAC_BLOCK_SIZE, FLAC_BLOCK_SIZE)
            .map_err(|e| format!("FLAC block size error: {e}"))?;
        self.stream_info
            .set_total_samples(self.total_samples as usize);
        let mut info_sink = ByteSink::new();
        self.stream_info
            .write(&mut info_sink)
            .map_err(|e| format!("FLAC StreamInfo serialize error: {e}"))?;
        self.file
            .seek(SeekFrom::Start(8))
            .and_then(|_| self.file.write_all(info_sink.as_slice()))
            .and_then(|_| self.file.flush())
            .map_err(|e| format!("Failed to finalize FLAC header: {e}"))?;
        Ok(())
    }
}

struct Mp3StreamingWriter {
    file: BufWriter<File>,
    encoder: Mp3Encoder,
    wrote_any: bool,
}

impl Mp3StreamingWriter {
    fn create(dest: &Path, bitrate_kbps: u32) -> Result<Self, String> {
        let file = BufWriter::new(
            File::create(dest).map_err(|e| format!("Failed to create MP3 file: {e}"))?,
        );
        let encoder = Mp3Encoder::new(Mp3EncoderConfig {
            bitrate_kbps,
            vbr_quality: None,
        });
        Ok(Self {
            file,
            encoder,
            wrote_any: false,
        })
    }

    fn drain(&mut self) -> Result<(), String> {
        loop {
            match self.encoder.next_packet() {
                Ok(pkt) => {
                    self.file
                        .write_all(&pkt)
                        .map_err(|e| format!("Failed to write MP3 packet: {e}"))?;
                    self.wrote_any = true;
                }
                Err(rusty_mp3::Error::Again) | Err(rusty_mp3::Error::Eof) => break,
                Err(e) => return Err(format!("MP3 encode error: {e}")),
            }
        }
        Ok(())
    }

    fn push_stereo(&mut self, interleaved: &[f32]) -> Result<(), String> {
        self.encoder
            .push_pcm_f32(interleaved, TARGET_CHANNELS as u16, TARGET_SAMPLE_RATE)
            .map_err(|e| format!("MP3 encode error: {e}"))?;
        self.drain()
    }

    fn finish(mut self) -> Result<(), String> {
        self.encoder.finish();
        self.drain()?;
        if let Some(tag) = self.encoder.lame_tag_frame() {
            if self.wrote_any {
                self.file
                    .seek(SeekFrom::Start(0))
                    .and_then(|_| self.file.write_all(tag))
                    .map_err(|e| format!("Failed to update MP3 Info header: {e}"))?;
            }
        }
        self.file
            .flush()
            .map_err(|e| format!("Failed to flush MP3 file: {e}"))?;
        Ok(())
    }
}

struct OggBufferingWriter {
    dest: std::path::PathBuf,
    encoder: VorbisEncoder,
}

impl OggBufferingWriter {
    fn create(dest: &Path, bitrate_kbps: u32) -> Result<Self, String> {
        let encoder = VorbisEncoder::new(VorbisEncoderConfig {
            bitrate_bps: Some(bitrate_kbps.saturating_mul(1000)),
            ..Default::default()
        });
        Ok(Self {
            dest: dest.to_path_buf(),
            encoder,
        })
    }

    fn push_stereo(&mut self, interleaved: &[f32]) -> Result<(), String> {
        self.encoder
            .push_pcm_f32(interleaved, TARGET_CHANNELS as u16, TARGET_SAMPLE_RATE)
            .map_err(|e| format!("Vorbis encode error: {e}"))
    }

    fn finish(mut self, cancel_flag: &AtomicBool) -> Result<bool, String> {
        if cancel_flag.load(Ordering::SeqCst) {
            return Ok(false);
        }
        self.encoder.finish();
        let headers = self.encoder.headers();
        if headers.len() < 3 {
            return Err("Vorbis encoder failed to produce stream headers.".to_string());
        }
        let header_refs: Vec<&[u8]> = headers.iter().take(3).map(Vec::as_slice).collect();
        let extradata = oxideav_ogg::mux::xiph_lace(&header_refs)
            .ok_or_else(|| "Failed to pack Vorbis Ogg headers.".to_string())?;

        let mut params = CodecParameters::audio(CodecId::new("vorbis"));
        params.channels = Some(TARGET_CHANNELS as u16);
        params.sample_rate = Some(TARGET_SAMPLE_RATE);
        params.extradata = extradata;

        let tb = TimeBase::from_rate(TARGET_SAMPLE_RATE);
        let streams = vec![OxideStreamInfo {
            index: 0,
            time_base: tb,
            duration: None,
            start_time: Some(0),
            params,
        }];

        let out_file =
            File::create(&self.dest).map_err(|e| format!("Failed to create OGG file: {e}"))?;
        let out: Box<dyn WriteSeek> = Box::new(out_file);
        let mut mux = oxideav_ogg::mux::open(out, &streams)
            .map_err(|e| format!("Failed to initialize OGG muxer: {e}"))?;
        mux.write_header()
            .map_err(|e| format!("Failed to write OGG header: {e}"))?;

        let mut header_packets_left = 3usize;
        loop {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(false);
            }
            match self.encoder.next_packet() {
                Ok(pkt) => {
                    if header_packets_left > 0 {
                        header_packets_left -= 1;
                        continue;
                    }
                    let mut opkt = OxidePacket::new(0, tb, pkt.data)
                        .with_pts(pkt.pts)
                        .with_duration(pkt.duration);
                    opkt.flags.keyframe = true;
                    mux.write_packet(&opkt)
                        .map_err(|e| format!("Failed to write OGG packet: {e}"))?;
                }
                Err(rusty_vorbis::Error::Eof) | Err(rusty_vorbis::Error::Again) => break,
                Err(e) => return Err(format!("Vorbis encode error: {e}")),
            }
        }
        mux.write_trailer()
            .map_err(|e| format!("Failed to finalize OGG file: {e}"))?;
        Ok(true)
    }
}

struct M4aStreamingWriter {
    encoder: AacEncoder,
    mux: Box<dyn oxideav_core::Muxer>,
    tb: TimeBase,
}

impl M4aStreamingWriter {
    fn create(dest: &Path, bitrate_kbps: u32) -> Result<Self, String> {
        let mut encoder = AacEncoder::new(AacEncoderConfig {
            bitrate_bps: bitrate_kbps.saturating_mul(1000),
            ..Default::default()
        });
        encoder.set_streaming(true);

        let mut params = CodecParameters::audio(CodecId::new("aac"));
        params.channels = Some(TARGET_CHANNELS as u16);
        params.sample_rate = Some(TARGET_SAMPLE_RATE);
        params.extradata = audio_specific_config_bytes(TARGET_SAMPLE_RATE, TARGET_CHANNELS as u16);

        let tb = TimeBase::from_rate(TARGET_SAMPLE_RATE);
        let streams = vec![OxideStreamInfo {
            index: 0,
            time_base: tb,
            duration: None,
            start_time: Some(0),
            params,
        }];

        let out_file = File::create(dest).map_err(|e| format!("Failed to create M4A file: {e}"))?;
        let out: Box<dyn WriteSeek> = Box::new(out_file);
        let mut opts = Mp4MuxerOptions::default();
        opts.brand = BrandPreset::M4a;
        opts.faststart = true;
        opts.large_mdat = true;
        // Skip AAC priming at playback. The final packet duration excludes end padding.
        opts.track_gapless = vec![
            TrackGapless::new(0, u64::from(encoder.priming_samples()), 0)
                .with_write_itunsmpb(false),
        ];

        let mut mux = oxideav_mp4::muxer::open_with_options(out, &streams, opts)
            .map_err(|e| format!("Failed to initialize M4A muxer: {e}"))?;
        mux.write_header()
            .map_err(|e| format!("Failed to write M4A header: {e}"))?;

        Ok(Self { encoder, mux, tb })
    }

    fn drain(&mut self) -> Result<(), String> {
        let mut next = self.encoder.next_packet();
        loop {
            match next {
                Ok(pkt) => {
                    next = self.encoder.next_packet();
                    let padding =
                        if matches!(next, Err(rusty_aac::Error::Eof | rusty_aac::Error::Again)) {
                            self.encoder.padding_samples().unwrap_or(0)
                        } else {
                            0
                        };
                    let mut opkt = OxidePacket::new(0, self.tb, pkt.data)
                        .with_pts(pkt.pts)
                        .with_dts(pkt.pts)
                        .with_duration(i64::from(pkt.duration) - i64::from(padding));
                    opkt.flags.keyframe = true;
                    self.mux
                        .write_packet(&opkt)
                        .map_err(|e| format!("Failed to write M4A packet: {e}"))?;
                }
                Err(rusty_aac::Error::Again) | Err(rusty_aac::Error::Eof) => break,
                Err(e) => return Err(format!("AAC encode error: {e}")),
            }
        }
        Ok(())
    }

    fn push_stereo(&mut self, interleaved: &[f32]) -> Result<(), String> {
        self.encoder
            .push_pcm(interleaved, TARGET_CHANNELS as u16, TARGET_SAMPLE_RATE)
            .map_err(|e| format!("AAC encode error: {e}"))?;
        self.drain()
    }

    fn finish(mut self) -> Result<(), String> {
        self.encoder.finish();
        self.drain()?;
        self.mux
            .write_trailer()
            .map_err(|e| format!("Failed to finalize M4A file: {e}"))?;
        Ok(())
    }
}

pub fn extract_audio_file(
    src: &Path,
    dest: &Path,
    format: AudioOutputFormat,
    bitrate_kbps: u32,
    cancel_flag: &AtomicBool,
    mut on_progress: impl FnMut(f32),
) -> Result<ExtractOutcome, String> {
    if cancel_flag.load(Ordering::SeqCst) {
        return Ok(ExtractOutcome::Cancelled);
    }

    let codecs = build_codec_registry();
    let mut reader = open_and_probe(src)?;
    let (track_id, time_base, duration_secs, audio_params) = {
        let track = select_audio_track(reader.as_ref())
            .ok_or_else(|| "No audio track found in this file.".to_string())?;
        let params = track
            .codec_params
            .as_ref()
            .and_then(|p| p.audio())
            .ok_or_else(|| "Selected track does not contain audio data.".to_string())?
            .clone();
        (
            track.id,
            track.time_base,
            track_duration_secs(track),
            params,
        )
    };

    let mut decoder = codecs
        .make_audio_decoder(&audio_params, &AudioDecoderOptions::default())
        .map_err(|e| friendly_symphonia_error(&e))?;

    let mut sink = AudioSink::create(dest, format, bitrate_kbps)?;
    let mut resampler: Option<StereoResampler> = None;
    let mut decoded_interleaved = Vec::<f32>::new();
    let mut stereo_interleaved = Vec::<f32>::new();
    let mut decoded_any = false;
    let mut last_bucket: i32 = -1;

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            return Ok(ExtractOutcome::Cancelled);
        }

        let packet_opt = match reader.next_packet() {
            Ok(pkt) => pkt,
            Err(SymphoniaError::IoError(err))
                if err.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            // A fatal read error after valid packets must not publish a partial export.
            Err(err) => return Err(friendly_symphonia_error(&err)),
        };

        let Some(packet) = packet_opt else {
            break;
        };

        if packet.track_id != track_id {
            continue;
        }

        if let (Some(total_s), Some(time)) = (
            duration_secs,
            time_base.and_then(|tb| tb.calc_time(packet.pts)),
        ) {
            let cur_s = time.as_secs_f64();
            if cur_s.is_finite() && cur_s >= 0.0 {
                let pct = ((cur_s / total_s) * 100.0).clamp(0.0, 99.0);
                let bucket = pct as i32;
                if bucket > last_bucket {
                    last_bucket = bucket;
                    on_progress(pct as f32);
                }
            }
        }

        match decoder.decode(&packet) {
            Ok(buf) => {
                let (sr, ch) = decoded_to_interleaved_f32(&buf, &mut decoded_interleaved);
                if sr == 0 || ch == 0 || decoded_interleaved.is_empty() {
                    continue;
                }
                decoded_any = true;
                remix_to_stereo_interleaved(&decoded_interleaved, ch, &mut stereo_interleaved);

                if let Some(existing) = resampler.as_ref() {
                    if existing.in_rate != sr {
                        if let Some(mut old) = resampler.take() {
                            old.flush(|chunk| sink.push_stereo(chunk))?;
                        }
                        resampler = Some(StereoResampler::new(sr)?);
                    }
                } else {
                    resampler = Some(StereoResampler::new(sr)?);
                }

                if let Some(rs) = resampler.as_mut() {
                    rs.push(&stereo_interleaved, |chunk| sink.push_stereo(chunk))?;
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(err) => return Err(friendly_symphonia_error(&err)),
        }
    }

    if let Some(mut rs) = resampler.take() {
        rs.flush(|chunk| sink.push_stereo(chunk))?;
    }

    if !decoded_any {
        return Err("No decodable audio frames found in this file.".to_string());
    }

    if cancel_flag.load(Ordering::SeqCst) {
        return Ok(ExtractOutcome::Cancelled);
    }

    if !sink.finish(cancel_flag)? {
        return Ok(ExtractOutcome::Cancelled);
    }

    let size = std::fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
    Ok(ExtractOutcome::Done(size))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;
    use tempfile::tempdir;

    #[test]
    fn resampling_preserves_length_and_last_frame() {
        for (rate, frames) in [
            (44100, 44100),
            (44100, 1024),
            (32000, 31),
            (96000, 4096),
            (48000, 7),
        ] {
            let mut resampler = StereoResampler::new(rate).unwrap();
            let mut input = vec![0.0; frames * 2];
            input[frames * 2 - 2] = 1.0;
            let mut output = Vec::new();
            let mut collect = |chunk: &[f32]| {
                output.extend_from_slice(chunk);
                Ok(())
            };
            for chunk in input.chunks(706) {
                resampler.push(chunk, &mut collect).unwrap();
            }
            resampler.flush(collect).unwrap();
            let expected = (frames as f64 * 48000.0 / rate as f64).round() as usize;
            assert_eq!(output.len(), expected * 2);
            assert!(output[output.len() - 6..].iter().any(|v| v.abs() > 0.05));
        }
    }

    #[test]
    fn stereo_remix_sanitizes_samples_and_skips_incomplete_frames() {
        let mut out = Vec::new();
        remix_to_stereo_interleaved(&[0.25, f32::NAN, 0.5], 2, &mut out);
        assert_eq!(out, [0.25, 0.0]);
        remix_to_stereo_interleaved(&[f32::INFINITY, -0.5], 1, &mut out);
        assert_eq!(out, [0.0, 0.0, -0.5, -0.5]);
        remix_to_stereo_interleaved(&[0.0; 7], 6, &mut out);
        assert_eq!(out, [0.0, 0.0]);
    }

    fn write_test_wav(path: &Path, sample_rate: u32, channels: u16, secs: f32) {
        let spec = hound::WavSpec {
            channels,
            sample_rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::create(path, spec).unwrap();
        let total_frames = (sample_rate as f32 * secs) as usize;
        for i in 0..total_frames {
            let t = i as f32 / sample_rate as f32;
            let sample = (0.3 * (TAU * 440.0 * t).sin() * 32_767.0) as i16;
            for _ in 0..channels {
                writer.write_sample(sample).unwrap();
            }
        }
        writer.finalize().unwrap();
    }

    #[test]
    fn probes_and_extracts_all_five_formats_with_resample_and_remix() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("tone_44k_mono.wav");
        write_test_wav(&src, 44_100, 1, 0.5);

        let dur = probe_duration_secs(&src).expect("expected duration from wav");
        assert!((dur - 0.5).abs() < 0.05, "unexpected duration: {dur}");

        let cancel = AtomicBool::new(false);
        for fmt in [
            AudioOutputFormat::Wav,
            AudioOutputFormat::Flac,
            AudioOutputFormat::Mp3,
            AudioOutputFormat::Ogg,
            AudioOutputFormat::M4a,
        ] {
            let dest = dir.path().join(format!("out.{}", fmt.extension()));
            let mut saw_progress = false;
            let outcome = extract_audio_file(&src, &dest, fmt, 192, &cancel, |pct| {
                if pct >= 0.0 {
                    saw_progress = true;
                }
            })
            .unwrap_or_else(|e| panic!("format {:?} failed: {e}", fmt));
            match outcome {
                ExtractOutcome::Done(bytes) => {
                    assert!(bytes > 100, "format {:?} output too small: {bytes}", fmt);
                }
                ExtractOutcome::Cancelled => panic!("unexpected cancel for {:?}", fmt),
            }
            // Verify Symphonia can re-open and decode the output file as stereo 48 kHz.
            let reader =
                open_and_probe(&dest).unwrap_or_else(|e| panic!("re-probe {:?} failed: {e}", fmt));
            let track = select_audio_track(reader.as_ref())
                .unwrap_or_else(|| panic!("no audio track in {:?}", fmt));
            let params = track.codec_params.as_ref().unwrap().audio().unwrap();
            assert_eq!(
                params.sample_rate,
                Some(48_000),
                "rate mismatch for {:?}",
                fmt
            );
            assert!(
                params.channels.as_ref().map(|c| c.count()) == Some(2),
                "channel mismatch for {:?}",
                fmt
            );
            let _ = saw_progress;
        }
    }

    #[test]
    fn cancels_extraction_cleanly() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("tone.wav");
        let dest = dir.path().join("out.wav");
        write_test_wav(&src, 48_000, 2, 0.25);

        let cancel = AtomicBool::new(true);
        let outcome =
            extract_audio_file(&src, &dest, AudioOutputFormat::Wav, 192, &cancel, |_| {}).unwrap();
        assert!(matches!(outcome, ExtractOutcome::Cancelled));
    }
}
