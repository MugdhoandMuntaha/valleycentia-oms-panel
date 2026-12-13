export interface SmsSendPayload {
    to: string;
    message: string;
    templateKey?: string;
}

export interface SmsSendResult {
    success: boolean;
    provider: string;
    messageId?: string;
    error?: string;
    rawResponse?: unknown;
}

export interface ISmsProvider {
    readonly name: string;
    send(payload: SmsSendPayload): Promise<SmsSendResult>;
}
