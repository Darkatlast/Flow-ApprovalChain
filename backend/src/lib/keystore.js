import { generateKeyPair, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import forge from 'node-forge';
import { sign, verifySignature } from './crypto.js';

const newKeyPair = () => promisify(generateKeyPair)('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function certificate({ publicKey, subject, issuer, issuerKey, years, extensions }) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = `00${randomBytes(15).toString('hex')}`; // leading 00 keeps it positive
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + years);
  cert.setSubject(subject);
  cert.setIssuer(issuer);
  cert.setExtensions(extensions);
  cert.sign(forge.pki.privateKeyFromPem(issuerKey), forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}

const utf8 = (name, value) => ({ name, value, valueTagClass: forge.asn1.Type.UTF8 });
const CA_NAME = [utf8('commonName', 'ApprovalChain Signing CA'), utf8('organizationName', 'Flow ApprovalChain')];
const CA_OWNER = 'key:ca';
const PLATFORM_OWNER = 'key:platform';

/** The internal certificate authority plus the platform's own sealing key. */
export class Keystore {
  #vault;
  #stored;

  constructor(vault, stored) {
    this.#vault = vault;
    this.#stored = stored;
    this.caPem = stored.ca.certPem;
    this.platformCertPem = stored.platform.certPem;
  }

  static async create(vault) {
    const pair = await newKeyPair();
    const certPem = certificate({
      publicKey: pair.publicKey, subject: CA_NAME, issuer: CA_NAME, issuerKey: pair.privateKey, years: 10,
      extensions: [
        { name: 'basicConstraints', cA: true, critical: true },
        { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
      ],
    });
    const store = new Keystore(vault, {
      ca: { certPem, privEnc: vault.seal(pair.privateKey, CA_OWNER) },
      platform: {},
    });
    store.#stored.platform = await store.issue(PLATFORM_OWNER, { commonName: 'ApprovalChain Platform Seal' }, 10);
    store.platformCertPem = store.#stored.platform.certPem;
    return store;
  }

  /** Load the keys, creating them on first start. Safe if two processes start together. */
  static async load(mainDb, vault) {
    const collection = mainDb.collection('keystore');
    const existing = await collection.findOne({ _id: 'root' });
    if (existing) return new Keystore(vault, existing);
    const created = await Keystore.create(vault);
    try {
      await collection.insertOne({ _id: 'root', ...created.#stored });
      return created;
    } catch (error) {
      if (error.code !== 11000) throw error;
      return new Keystore(vault, await collection.findOne({ _id: 'root' }));
    }
  }

  /** Create a signing key and certificate for a person. The private key is returned encrypted for `owner`. */
  async issue(owner, { commonName, email }, years = 2) {
    const pair = await newKeyPair();
    const subject = [utf8('commonName', commonName), utf8('organizationName', 'Flow ApprovalChain')];
    const certPem = certificate({
      publicKey: pair.publicKey, subject, issuer: CA_NAME, years,
      issuerKey: this.#vault.open(this.#stored.ca.privEnc, CA_OWNER),
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true },
        ...(email ? [{ name: 'subjectAltName', altNames: [{ type: 1, value: email }] }] : []),
      ],
    });
    return { certPem, privEnc: this.#vault.seal(pair.privateKey, owner) };
  }

  signAsPlatform(data) {
    return sign(this.#vault.open(this.#stored.platform.privEnc, PLATFORM_OWNER), data);
  }

  verifyPlatform(data, signature) {
    return verifySignature(this.platformCertPem, data, signature, this.caPem);
  }
}
