export type EmailTypeName = "domain" | "plusGmail" | "dotGmail" | "googleMail";
export type EmailTypeInput = EmailTypeName | 1 | 2 | 3 | 8;

export const BASE_URL: string;
export const TEN_MINUTE_DOMAIN: string;
export const EMAIL_TYPES: Readonly<{
  domain: 1;
  plusGmail: 2;
  dotGmail: 3;
  googleMail: 8;
}>;

export class EmailnatorError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status?: number, body?: unknown);
}

export interface Session {
  base: string;
  version: number;
  cookies: Record<string, string>;
  xsrf: string | null;
}

export interface InboxMessage {
  id: string;
  messageID: string;
  from: string;
  subject: string;
  timestamp: number | null;
  time_ago: string;
  time: string;
  locked: boolean;
}

export interface FullMessage {
  id: string;
  from: string;
  subject: string;
  date: number | null;
  content: string;
  html: string;
  text: string;
  otp: string | null;
  links: string[];
}

export interface InboxOptions {
  limit?: number;
  from?: string;
  subject?: string;
  signal?: AbortSignal;
}

export interface WaitMessageOptions {
  timeout?: number;
  interval?: number;
  ignoreExisting?: boolean;
  from?: string;
  subject?: string;
  signal?: AbortSignal;
}

export interface WaitOTPOptions extends WaitMessageOptions {
  pattern?: RegExp | null;
  returnMessage?: boolean;
}

export function resolveTypeIds(types?: EmailTypeInput[]): number[];
export function getInboxUrl(email: string): string;
export function htmlToText(html?: string): string;
export function extractOTP(input: string, pattern?: RegExp | null): string | null;
export function extractLinks(htmlOrText?: string): string[];
export function getSession(): Promise<Session>;

export function generateEmail(types?: EmailTypeInput[]): Promise<string>;
export function generateEmail(session: Session, types?: EmailTypeInput[]): Promise<string>;

export function generateBulk(count?: number, types?: EmailTypeInput[]): Promise<string[]>;
export function generate10MinEmail(username?: string | null): Promise<string>;
export function extendEmail(email: string): Promise<unknown>;
export function extendEmail(session: Session, email: string): Promise<unknown>;

export function getInbox(email: string, options?: InboxOptions): Promise<InboxMessage[]>;
export function getInbox(session: Session, email: string, options?: InboxOptions): Promise<InboxMessage[]>;

export function getMessage(messageId: string): Promise<FullMessage>;
export function getMessage(email: string, messageId: string): Promise<FullMessage>;
export function getMessage(session: Session, email: string, messageId: string): Promise<FullMessage>;

export function deleteMessage(messageId: string): Promise<unknown>;
export function deleteMessage(session: Session, messageId: string): Promise<unknown>;

export function waitForMessage(email: string, options?: WaitMessageOptions): Promise<FullMessage>;
export function waitForMessage(session: Session, email: string, options?: WaitMessageOptions): Promise<FullMessage>;

export function waitForOTP(email: string, options?: WaitOTPOptions & { returnMessage?: false }): Promise<string>;
export function waitForOTP(email: string, options: WaitOTPOptions & { returnMessage: true }): Promise<{ otp: string; message: FullMessage }>;
export function waitForOTP(session: Session, email: string, options?: WaitOTPOptions): Promise<string | { otp: string; message: FullMessage }>;

export function createAndWaitOTP(options?: WaitOTPOptions & { types?: EmailTypeInput[] }): Promise<{
  email: string;
  session: Session;
  inboxUrl: string;
  getInbox: (opts?: InboxOptions) => Promise<InboxMessage[]>;
  waitForMessage: (opts?: WaitMessageOptions) => Promise<FullMessage>;
  waitForOTP: (opts?: WaitOTPOptions) => Promise<string | { otp: string; message: FullMessage }>;
}>;
