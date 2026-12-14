// Shared by the owner setup form and the server. The server validates
// every path component again when listing or opening a file.
const privateName =
  /^(?:appdata|shipmate-admin|connector(?:\.json|\.log|\.lock)?|shipmate-host\.sh|unraid-api\.sh|start\.sh|passwd|shadow|ssh|authorized_keys|id_(?:rsa|dsa|ed25519|ecdsa).*|postgres|credentials?|secrets?|tokens?|private[-_]?keys?|config|env|etc|proc|sys|dev|root|boot)(?:$|\.)|\.(?:key|pem|p12|pfx|kdbx|env|sqlite3?|db|jks|ovpn|crt|der|keystore)$/i;
const sensitive =
  /(?:^|[._ -])(?:api[-_]?keys?|credentials?|passwords?|secrets?|tokens?|private[-_]?keys?|auth|shipmate-admin|appdata)(?:$|[._ -])/i;
export function sensitiveFileName(name: string) {
  return sensitive.test(name);
}
export function validSharedFileName(name: string) {
  return (
    !!name &&
    name.trim() === name &&
    !name.startsWith(".") &&
    !/[\p{Cc}\p{Cf}\\/:]/u.test(name) &&
    !privateName.test(name) &&
    !sensitive.test(name) &&
    !/\p{Cs}/u.test(name) &&
    new TextEncoder().encode(name).length <= 255
  );
}
