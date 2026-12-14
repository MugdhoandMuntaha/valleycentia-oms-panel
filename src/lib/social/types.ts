export type SocialChannel = 'instagram' | 'messenger' | 'whatsapp';
export type SocialConversationStatus = 'collecting' | 'ready_for_review' | 'order_created' | 'dismissed';
export type SocialLlmProviderType = 'gemini' | 'openai_compatible' | 'anthropic' | 'heuristic';

export interface NormalizedInboundMessage {
    channel: SocialChannel;
    externalMessageId: string;
    threadId: string;
    senderId: string;
    senderName: string | null;
    senderHandle: string | null;
    senderPhone: string | null;
    role: 'customer' | 'merchant';
    text: string;
    mediaUrls: string[];
    timestamp: Date;
}

export interface CatalogSizeCandidate {
    sizeId: string;
    label: string;
    mlValue: string | null;
    price: number;
    stockQuantity: number;
}

export interface CatalogProductCandidate {
    productId: string;
    name: string;
    sku: string | null;
    basePrice: number;
    stockQuantity: number;
    imageUrl?: string | null;
    sizes: CatalogSizeCandidate[];
}

export interface ExtractedOrderItem {
    productId: string | null;
    productName: string;
    sizeId: string | null;
    sizeLabel: string | null;
    unitPrice: number;
    quantity: number;
    matchScore: number;
    rawMention: string;
}

export interface SocialOrderExtraction {
    provider: SocialLlmProviderType;
    isOrderIntent: boolean;
    confidence: number;
    customerName: string | null;
    customerPhone: string | null;
    addressLine1: string | null;
    city: string | null;
    notes: string | null;
    items: ExtractedOrderItem[];
    missingFields: string[];
    summary: string | null;
    extractedAt: string | null;
}

export interface SocialMessageDto {
    externalMessageId: string;
    role: 'customer' | 'merchant';
    text: string;
    mediaUrls: string[];
    timestamp: string;
}

export interface SocialConversationDto {
    id: string;
    channel: SocialChannel;
    threadId: string;
    sessionKey: string;
    senderId: string;
    senderName: string | null;
    senderHandle: string | null;
    senderPhone: string | null;
    status: SocialConversationStatus;
    messages: SocialMessageDto[];
    extraction: SocialOrderExtraction;
    orderId: string | null;
    orderNumber: string | null;
    autoCreated: boolean;
    lastMessageAt: string;
    createdAt: string;
}

export interface SocialIntegrationStatus {
    metaAppSecretConfigured: boolean;
    metaVerifyTokenConfigured: boolean;
    twilioAuthTokenConfigured: boolean;
    whatsappOutboundConfigured: boolean;
    messengerOutboundConfigured: boolean;
    instagramOutboundConfigured: boolean;
    metaGraphVersion: string;
    publicWebhookUrl: string;
    llmProvider: string | null;
    autoCreateEnabled: boolean;
    minConfidence: number;
}

export interface SocialOrderOverrides {
    customerName: string;
    customerPhone: string;
    addressLine1: string;
    city: string;
    notes?: string;
    items: Array<{
        productId: string;
        sizeId?: string | null;
        quantity: number;
    }>;
}
