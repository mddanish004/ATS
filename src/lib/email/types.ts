export type EmailMessage = {
  to: string;
  subject: string;
  body: string;
  fromEmail?: string;
  fromName?: string;
};

export type SentEmail = {
  provider: string;
  providerMessageId: string;
};

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<SentEmail>;
}
