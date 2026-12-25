import { expect, test } from "bun:test";
import {
  applyQueryParamsToUrl,
  exportAsCurl,
  exportAsFetch,
  extractUrlQueryParams,
  makeKv,
  parseCurlCommand,
  prettyFormatBody,
} from "../src/lib/apiClient";

test("parseCurlCommand parses method, headers, bearer auth, and json body", () => {
  const curl = `curl -X POST 'https://api.example.com/users' -H 'Authorization: Bearer mytoken' -H 'X-App: luremo' -d '{"name":"Ada"}'`;
  const req = parseCurlCommand(curl);
  expect(req).not.toBeNull();
  expect(req!.method).toBe("POST");
  expect(req!.url).toBe("https://api.example.com/users");
  expect(req!.auth.kind).toBe("bearer");
  expect(req!.auth.token).toBe("mytoken");
  expect(req!.body.mode).toBe("json");
  expect(req!.headers[0].key).toBe("X-App");
});

test("exportAsCurl and exportAsFetch mask secrets by default", () => {
  const req = parseCurlCommand(
    `curl -X POST 'https://api.example.com/v1' -H 'Authorization: Bearer supersecret' -d '{"a":1}'`,
  )!;
  const exported = exportAsCurl(req, true);
  expect(exported).not.toContain("supersecret");
  expect(exported).toContain("$TOKEN");

  const fetched = exportAsFetch(req, true);
  expect(fetched).toContain("fetch(");
  expect(fetched).not.toContain("supersecret");
});

test("query param sync and JSON pretty formatting work cleanly", () => {
  const params = extractUrlQueryParams("https://example.com/search?q=hello+world&page=2");
  expect(params.map((p) => [p.key, p.value])).toEqual([
    ["q", "hello world"],
    ["page", "2"],
  ]);
  const rebuilt = applyQueryParamsToUrl("https://example.com/search?old=1", [
    makeKv("a", "1", true),
    makeKv("b", "2", false),
  ]);
  expect(rebuilt).toBe("https://example.com/search?a=1");
  expect(prettyFormatBody('{"a":1}', "application/json")).toBe('{\n  "a": 1\n}');
});
