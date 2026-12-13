export interface NormalizedCourierStatus {
    rawStatus: string;
    internalCourierStatus: string;
    suggestedOrderStatus: string;
}

export type StatusNormalizerFn = (rawStatus: string) => NormalizedCourierStatus;
