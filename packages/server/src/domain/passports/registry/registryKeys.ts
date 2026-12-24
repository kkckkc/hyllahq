import { createHash, generateKeyPairSync } from 'node:crypto';

/**
 * A key pair to sign in to the EU registry with, which takes ES384. The id is the one the
 * registry gives the public key by itself: the SHA-256 of its DER form, in base64url.
 */
export const newRegistryKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
  return {
    id: createHash('sha256')
      .update(publicKey.export({ type: 'spki', format: 'der' }))
      .digest('base64url'),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  };
};
