export interface PasskeyCreationOptionsJSON {
  publicKey: Omit<PublicKeyCredentialCreationOptions, 'challenge' | 'user' | 'excludeCredentials'> & {
    challenge: string
    user: Omit<PublicKeyCredentialUserEntity, 'id'> & { id: string }
    excludeCredentials?: PasskeyDescriptorJSON[]
  }
}

export interface PasskeyRequestOptionsJSON {
  publicKey: Omit<PublicKeyCredentialRequestOptions, 'challenge' | 'allowCredentials'> & {
    challenge: string
    allowCredentials?: PasskeyDescriptorJSON[]
  }
}

interface PasskeyDescriptorJSON {
  id: string
  type: 'public-key'
  transports?: AuthenticatorTransport[]
}

export interface SerializedPasskeyCredential {
  id: string
  rawId: string
  type: 'public-key'
  authenticatorAttachment: string | null
  clientExtensionResults: AuthenticationExtensionsClientOutputs
  response: Record<string, unknown>
}

function decodeBase64URL(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  return bytes.buffer
}

function encodeBase64URL(value: ArrayBuffer): string {
  const bytes = new Uint8Array(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function toCreationOptions(options: PasskeyCreationOptionsJSON): PublicKeyCredentialCreationOptions {
  const { challenge, user, excludeCredentials = [], ...rest } = options.publicKey
  return {
    ...rest,
    challenge: decodeBase64URL(challenge),
    user: { ...user, id: decodeBase64URL(user.id) },
    excludeCredentials: excludeCredentials.map((descriptor) => ({
      ...descriptor,
      id: decodeBase64URL(descriptor.id),
    })),
  }
}

export function toRequestOptions(options: PasskeyRequestOptionsJSON): PublicKeyCredentialRequestOptions {
  const { challenge, allowCredentials = [], ...rest } = options.publicKey
  return {
    ...rest,
    challenge: decodeBase64URL(challenge),
    allowCredentials: allowCredentials.map((descriptor) => ({
      ...descriptor,
      id: decodeBase64URL(descriptor.id),
    })),
  }
}

export function serializePasskeyCredential(credential: PublicKeyCredential): SerializedPasskeyCredential {
  const response = credential.response
  const common = {
    id: credential.id,
    rawId: encodeBase64URL(credential.rawId),
    type: 'public-key' as const,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
  }

  if ('attestationObject' in response) {
    const attestationResponse = response as AuthenticatorAttestationResponse & {
      getTransports?: () => AuthenticatorTransport[]
    }
    return {
      ...common,
      response: {
        attestationObject: encodeBase64URL(attestationResponse.attestationObject),
        clientDataJSON: encodeBase64URL(attestationResponse.clientDataJSON),
        transports: attestationResponse.getTransports?.() ?? [],
      },
    }
  }

  const assertionResponse = response as AuthenticatorAssertionResponse
  return {
    ...common,
    response: {
      authenticatorData: encodeBase64URL(assertionResponse.authenticatorData),
      clientDataJSON: encodeBase64URL(assertionResponse.clientDataJSON),
      signature: encodeBase64URL(assertionResponse.signature),
      userHandle: assertionResponse.userHandle ? encodeBase64URL(assertionResponse.userHandle) : null,
    },
  }
}

export function passkeysAvailable(): boolean {
  return window.isSecureContext && 'PublicKeyCredential' in window && 'credentials' in navigator
}
