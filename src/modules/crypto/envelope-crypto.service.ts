// src/modules/crypto/envelope-crypto.service.ts
//
// Envelope encryption, ক্লাউড KMS ছাড়া:
//   - প্রতিটা চিঠির নিজস্ব random DEK (32 byte) দিয়ে চিঠি AES-256-GCM এনক্রিপ্ট হয়।
//   - DEK-টা master key (সার্ভারের env/ফাইলে) দিয়ে AES-256-GCM-এ wrap হয়।
//   - DB-তে যায় শুধু ciphertext + wrapped DEK + keyProvider/keyVersion। master key কখনো DB বা কোডে যায় না।
//
// Rotation: নতুন master key যোগ করুন (LETTER_MASTER_KEY_V2), LETTER_KEY_ACTIVE_VERSION=v2 করুন।
// নতুন চিঠি V2 ব্যবহার করবে, পুরনো চিঠি V1 দিয়েই পড়া যাবে (V1 key রেখে দিতে হবে)।

import {
  Injectable,
  Logger,
  OnModuleInit,
} from "@nestjs/common";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "crypto";
import { readFileSync, statSync } from "fs";

export const KEY_PROVIDER_LOCAL = "local";

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ALGO = "aes-256-gcm";

// 32 byte = base64-এ ঠিক ৪৪ অক্ষর (শেষে একটা '=')
const BASE64_32_BYTES = /^[A-Za-z0-9+/]{43}=$/;
const VERSION_RE = /^v[0-9]+$/;

export interface SealedPayload {
  /** base64( iv | tag | ciphertext ) */
  ciphertext: string;
  /** base64( iv | tag | wrappedDek ) */
  wrappedDek: string;
  keyProvider: string;
  keyVersion: string;
}

@Injectable()
export class EnvelopeCryptoService implements OnModuleInit {
  private readonly logger = new Logger(EnvelopeCryptoService.name);
  private keys = new Map<string, Buffer>();
  private activeVersion!: string;

  // অ্যাপ চালুর সময়ই সব যাচাই হয়। key না থাকলে বা ভুল দৈর্ঘ্যের হলে অ্যাপ চালুই হবে না।
  onModuleInit() {
    this.assertNotRoot();
    this.loadKeys();
    this.selfTest();
    this.logger.log(
      `Letter encryption ready (provider=${KEY_PROVIDER_LOCAL}, active=${this.activeVersion}, loaded=[${[...this.keys.keys()].join(", ")}])`,
    );
  }

  get activeKeyVersion(): string {
    return this.activeVersion;
  }

  // ==================================================
  // PUBLIC API
  // ==================================================

  /** plaintext এনক্রিপ্ট করে। letterId AAD হিসেবে বাঁধা থাকে, তাই এক চিঠির ciphertext অন্য চিঠিতে বসালে খুলবে না। */
  seal(plainText: string, letterId: string): SealedPayload {
    const keyVersion = this.activeVersion;
    const masterKey = this.getKey(keyVersion);

    const dek = randomBytes(KEY_BYTES);
    try {
      const ciphertext = this.gcmEncrypt(
        dek,
        Buffer.from(plainText, "utf8"),
        this.contentAad(letterId),
      );
      const wrappedDek = this.gcmEncrypt(
        masterKey,
        dek,
        this.dekAad(KEY_PROVIDER_LOCAL, keyVersion, letterId),
      );

      return {
        ciphertext: ciphertext.toString("base64"),
        wrappedDek: wrappedDek.toString("base64"),
        keyProvider: KEY_PROVIDER_LOCAL,
        keyVersion,
      };
    } finally {
      dek.fill(0);
    }
  }

  /** ciphertext + wrapped DEK থেকে plaintext ফেরত দেয়। ভুল key/tamper হলে throw করে। */
  open(
    payload: Pick<SealedPayload, "ciphertext" | "wrappedDek" | "keyProvider" | "keyVersion">,
    letterId: string,
  ): string {
    if (payload.keyProvider !== KEY_PROVIDER_LOCAL) {
      throw new Error(`Unsupported key provider: ${payload.keyProvider}`);
    }

    const masterKey = this.getKey(payload.keyVersion);
    const dek = this.gcmDecrypt(
      masterKey,
      Buffer.from(payload.wrappedDek, "base64"),
      this.dekAad(payload.keyProvider, payload.keyVersion, letterId),
    );

    try {
      const plain = this.gcmDecrypt(
        dek,
        Buffer.from(payload.ciphertext, "base64"),
        this.contentAad(letterId),
      );
      return plain.toString("utf8");
    } finally {
      dek.fill(0);
    }
  }

  /**
   * শুধু DEK আবার wrap করে active version দিয়ে (চিঠির লেখা ছোঁয়া হয় না)।
   * Rotation বা ভবিষ্যতে Cloud KMS-এ যাওয়ার সময় এটাই কাজে লাগবে।
   */
  rewrapDek(
    wrappedDek: string,
    fromProvider: string,
    fromVersion: string,
    letterId: string,
  ): { wrappedDek: string; keyProvider: string; keyVersion: string } {
    if (fromProvider !== KEY_PROVIDER_LOCAL) {
      throw new Error(`Unsupported key provider: ${fromProvider}`);
    }

    const oldKey = this.getKey(fromVersion);
    const dek = this.gcmDecrypt(
      oldKey,
      Buffer.from(wrappedDek, "base64"),
      this.dekAad(fromProvider, fromVersion, letterId),
    );

    try {
      const newVersion = this.activeVersion;
      const rewrapped = this.gcmEncrypt(
        this.getKey(newVersion),
        dek,
        this.dekAad(KEY_PROVIDER_LOCAL, newVersion, letterId),
      );
      return {
        wrappedDek: rewrapped.toString("base64"),
        keyProvider: KEY_PROVIDER_LOCAL,
        keyVersion: newVersion,
      };
    } finally {
      dek.fill(0);
    }
  }

  // ==================================================
  // INTERNALS
  // ==================================================

  private contentAad(letterId: string): Buffer {
    return Buffer.from(`unseal:content:v1:${letterId}`, "utf8");
  }

  private dekAad(provider: string, version: string, letterId: string): Buffer {
    return Buffer.from(`unseal:dek:v1:${provider}:${version}:${letterId}`, "utf8");
  }

  private gcmEncrypt(key: Buffer, plain: Buffer, aad: Buffer): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGO, key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(aad);
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), enc]);
  }

  private gcmDecrypt(key: Buffer, packed: Buffer, aad: Buffer): Buffer {
    if (packed.length < IV_BYTES + TAG_BYTES) {
      throw new Error("Ciphertext too short");
    }
    const iv = packed.subarray(0, IV_BYTES);
    const tag = packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const data = packed.subarray(IV_BYTES + TAG_BYTES);

    const decipher = createDecipheriv(ALGO, key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }

  private getKey(version: string): Buffer {
    const key = this.keys.get(version);
    if (!key) {
      // key version না থাকলে চিঠি পড়া যাবে না: সেটা চুপচাপ এড়িয়ে না গিয়ে স্পষ্ট error
      throw new Error(`Master key version "${version}" is not loaded`);
    }
    return key;
  }

  private loadKeys() {
    this.activeVersion = (process.env.LETTER_KEY_ACTIVE_VERSION || "v1").trim();
    if (!VERSION_RE.test(this.activeVersion)) {
      throw new Error(
        `LETTER_KEY_ACTIVE_VERSION must look like "v1", "v2"... (got "${this.activeVersion}")`,
      );
    }

    // LETTER_MASTER_KEY_V1, LETTER_MASTER_KEY_V1_FILE, V2 ... সব খুঁজে লোড করা হয়
    const versions = new Set<string>();
    for (const name of Object.keys(process.env)) {
      const m = /^LETTER_MASTER_KEY_(V[0-9]+)(_FILE)?$/.exec(name);
      if (m) versions.add(m[1].toLowerCase());
    }
    versions.add(this.activeVersion);

    for (const version of versions) {
      const upper = version.toUpperCase();
      const inline = process.env[`LETTER_MASTER_KEY_${upper}`];
      const filePath = process.env[`LETTER_MASTER_KEY_${upper}_FILE`];

      if (inline && filePath) {
        throw new Error(
          `Set only one of LETTER_MASTER_KEY_${upper} or LETTER_MASTER_KEY_${upper}_FILE`,
        );
      }

      let raw: string | undefined;
      if (filePath) {
        this.assertFileIsPrivate(filePath, upper);
        raw = readFileSync(filePath, "utf8").trim();
      } else {
        raw = inline?.trim();
      }

      if (!raw) {
        throw new Error(
          `Master key for version "${version}" is missing. Set LETTER_MASTER_KEY_${upper} (generate with: openssl rand -base64 32)`,
        );
      }
      if (!BASE64_32_BYTES.test(raw)) {
        throw new Error(
          `Master key for version "${version}" must be exactly 32 random bytes, base64-encoded (openssl rand -base64 32)`,
        );
      }

      const key = Buffer.from(raw, "base64");
      if (key.length !== KEY_BYTES) {
        throw new Error(`Master key for version "${version}" is not 32 bytes`);
      }
      this.keys.set(version, key);
    }
  }

  // ফাইল permission শুধু অ্যাপ-ইউজারের (600) হতে হবে; অন্যথায় চালুই হবে না
  private assertFileIsPrivate(filePath: string, upper: string) {
    if (process.platform === "win32") return;
    const st = statSync(filePath);
    if ((st.mode & 0o077) !== 0) {
      throw new Error(
        `LETTER_MASTER_KEY_${upper}_FILE (${filePath}) is readable by other users. Run: chmod 600 ${filePath}`,
      );
    }
  }

  // production-এ অ্যাপ root হিসেবে চলবে না
  private assertNotRoot() {
    if (
      process.env.NODE_ENV === "production" &&
      typeof process.getuid === "function" &&
      process.getuid() === 0
    ) {
      throw new Error("Refusing to run as root in production. Run the app as an unprivileged user.");
    }
  }

  private selfTest() {
    const probe = "unseal-selftest-\u0985\u0986";
    const id = "000000000000000000000000";
    const sealed = this.seal(probe, id);
    if (this.open(sealed, id) !== probe) {
      throw new Error("Envelope encryption self-test failed");
    }
  }
}
