// Passkeys (WebAuthn), for signing in and for adding one on the Account screen.

// Passkeys (WebAuthn): the server sends options as JSON with base64url bytes; browsers want ArrayBuffers.
export const fromB64 = (v) => Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer;
export const toB64 = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
export const withIds = (list) => (list ?? []).map((c) => ({ ...c, id: fromB64(c.id) }));
export const passkey = {
  supported: !!window.PublicKeyCredential && window.isSecureContext,
  async create(o) {
    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON
      ? PublicKeyCredential.parseCreationOptionsFromJSON(o)
      : {
          ...o,
          challenge: fromB64(o.challenge),
          user: { ...o.user, id: fromB64(o.user.id) },
          excludeCredentials: withIds(o.excludeCredentials),
        };
    const c = await navigator.credentials.create({ publicKey });
    if (c.toJSON) return c.toJSON();
    return {
      id: c.id,
      rawId: toB64(c.rawId),
      type: c.type,
      authenticatorAttachment: c.authenticatorAttachment,
      clientExtensionResults: c.getClientExtensionResults(),
      response: {
        clientDataJSON: toB64(c.response.clientDataJSON),
        attestationObject: toB64(c.response.attestationObject),
        transports: c.response.getTransports?.() ?? [],
      },
    };
  },
  async get(o, extra = {}) {
    const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON
      ? PublicKeyCredential.parseRequestOptionsFromJSON(o)
      : { ...o, challenge: fromB64(o.challenge), allowCredentials: withIds(o.allowCredentials) };
    const c = await navigator.credentials.get({ publicKey, ...extra });
    if (!c) return null;
    if (c.toJSON) return c.toJSON();
    return {
      id: c.id,
      rawId: toB64(c.rawId),
      type: c.type,
      authenticatorAttachment: c.authenticatorAttachment,
      clientExtensionResults: c.getClientExtensionResults(),
      response: {
        clientDataJSON: toB64(c.response.clientDataJSON),
        authenticatorData: toB64(c.response.authenticatorData),
        signature: toB64(c.response.signature),
        userHandle: c.response.userHandle ? toB64(c.response.userHandle) : undefined,
      },
    };
  },
};
