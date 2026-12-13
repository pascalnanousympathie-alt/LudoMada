import test from "node:test";
import assert from "node:assert/strict";
import { consentFormAction } from "../api/router.mjs";
import { setSecurityHeaders } from "../lib/security.mjs";

function policy(uri) {
  const headers = {};
  setSecurityHeaders({ setHeader(k, v) { headers[k] = v; } }, consentFormAction(uri));
  return headers["Content-Security-Policy"];
}

test("Non-consent pages retain the default form policy", () => {
  assert.match(policy(), /form-action 'self' https:\/\/accounts\.google\.com;/);
});
for (const path of ["/connector_platform_oauth_redirect", "/connector/oauth/sample_1"]) {
  test("Consent permits the validated callback " + path, () => {
    const url = "https://chatgpt.com" + path;
    assert.equal(policy(url), policy().replace("https://accounts.google.com", url));
  });
}
for (const url of [
  "https://chatgpt.com.invalid/connector_platform_oauth_redirect",
  "https://chatgpt.com/other", "http://chatgpt.com/connector/oauth/id",
  "https://chatgpt.com/connector/oauth/id?x=1", "https://chatgpt.com/connector/oauth/id#abc",
  "https://chatgpt.com:123/connector/oauth/id", "https://chatgpt.com/connector/oauth/a;b"
]) test("Consent rejects " + url, () => assert.equal(policy(url), policy()));
