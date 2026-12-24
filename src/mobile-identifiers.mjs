// SPDX-License-Identifier: MPL-2.0
// Bundle browser implementations only. WKWebView may expose getRandomValues
// without exposing randomUUID or SubtleCrypto on a custom URL scheme.
export { v4 as randomUUID } from "uuid";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

export function sha256Hex(value) {
  return bytesToHex(sha256(value));
}
