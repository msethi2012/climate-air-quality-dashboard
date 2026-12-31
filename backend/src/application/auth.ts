import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AppError } from '../domain/errors';
import type { Repository, User } from '../domain/storage';
import type { Settings } from '../infrastructure/config';

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, 64, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt);
  return `${salt}:${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = await derive(password, salt);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
}

export function publicUser(user: User): PublicUser {
  return { id: user.id, email: user.email, name: user.name };
}

export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly repo: Repository,
    private readonly settings: Pick<
      Settings,
      'jwtSecret' | 'jwtExpiresInSeconds' | 'demoEnabled' | 'demoEmail' | 'demoPassword'
    >,
  ) {}

  async seedDemo(): Promise<void> {
    if (!this.settings.demoEnabled) return;
    const existing = await this.repo.findUserByEmail(this.settings.demoEmail);
    if (!existing) {
      await this.create(this.settings.demoEmail, this.settings.demoPassword, 'Demo User');
    }
  }

  private async create(email: string, password: string, name: string): Promise<User> {
    const user: User = {
      id: randomUUID(),
      email: email.trim().toLowerCase(),
      name: name.trim(),
      passwordHash: await hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    await this.repo.createUser(user);
    return user;
  }

  private session(user: User) {
    const token = jwt.sign({}, this.settings.jwtSecret, {
      algorithm: 'HS256',
      subject: user.id,
      issuer: 'climate-air-quality-dashboard',
      expiresIn: this.settings.jwtExpiresInSeconds,
    });
    return { token, user: publicUser(user) };
  }

  async register(email: string, password: string, name: string) {
    return this.session(await this.create(email, password, name));
  }

  async login(email: string, password: string) {
    const user = await this.repo.findUserByEmail(email.trim().toLowerCase());
    if (!user) {
      this.dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
      await verifyPassword(password, await this.dummyHash);
      throw new AppError(401, 'invalid_credentials', 'Incorrect email or password.');
    }
    if (!(await verifyPassword(password, user.passwordHash))) {
      throw new AppError(401, 'invalid_credentials', 'Incorrect email or password.');
    }
    return this.session(user);
  }

  async authenticate(token: string): Promise<PublicUser> {
    let id: string | undefined;
    try {
      const payload = jwt.verify(token, this.settings.jwtSecret, {
        algorithms: ['HS256'],
        issuer: 'climate-air-quality-dashboard',
      });
      if (typeof payload !== 'string') id = payload.sub;
    } catch {
      throw new AppError(401, 'unauthorized', 'Your session is invalid or has expired. Please sign in again.');
    }
    const user = id ? await this.repo.findUserById(id) : null;
    if (!user) {
      throw new AppError(401, 'unauthorized', 'Your session is invalid or has expired. Please sign in again.');
    }
    return publicUser(user);
  }
}
