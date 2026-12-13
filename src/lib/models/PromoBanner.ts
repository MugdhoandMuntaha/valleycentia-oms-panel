import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IPromoBanner extends Document {
    _id: mongoose.Types.ObjectId;
    position: number; // 1 to 4 (unique)
    title: string;
    imageUrl: string | null;
    mobileImageUrl: string | null;
    videoUrl: string | null;
    videoPosterUrl: string | null;
    linkUrl: string | null;
    altText: string;
    isActive: boolean;
    updatedBy: string | null;
    createdAt: Date;
    updatedAt: Date;
}

const PromoBannerSchema = new Schema<IPromoBanner>(
    {
        position: {
            type: Number,
            required: true,
            unique: true,
            min: 1,
            max: 4,
        },
        title: {
            type: String,
            required: true,
            trim: true,
        },
        imageUrl: {
            type: String,
            default: null,
        },
        mobileImageUrl: {
            type: String,
            default: null,
        },
        videoUrl: {
            type: String,
            default: null,
        },
        videoPosterUrl: {
            type: String,
            default: null,
        },
        linkUrl: {
            type: String,
            default: null,
        },
        altText: {
            type: String,
            default: '',
            trim: true,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
        updatedBy: {
            type: String,
            default: null,
        },
    },
    {
        timestamps: true,
        collection: 'promo_banners',
    }
);

PromoBannerSchema.pre('validate', function () {
    const normalize = (v: string | null | undefined): string | null => {
        if (typeof v !== 'string') return null;
        const trimmed = v.trim();
        return trimmed.length > 0 ? trimmed : null;
    };

    this.imageUrl = normalize(this.imageUrl);
    this.mobileImageUrl = normalize(this.mobileImageUrl);
    this.videoUrl = normalize(this.videoUrl);
    this.videoPosterUrl = normalize(this.videoPosterUrl);
    this.linkUrl = normalize(this.linkUrl);

    if (this.linkUrl) {
        const isValidLink = this.linkUrl.startsWith('/') || this.linkUrl.startsWith('https://');
        if (!isValidLink) {
            this.invalidate('linkUrl', 'Link must be a relative path or an https URL.');
        }
    }

    if (!this.imageUrl && !this.mobileImageUrl && !this.videoUrl) {
        this.invalidate('imageUrl', 'Add an image or a video.');
    }
});

PromoBannerSchema.index({ isActive: 1, position: 1 });

const PromoBanner: Model<IPromoBanner> =
    mongoose.models.PromoBanner || mongoose.model<IPromoBanner>('PromoBanner', PromoBannerSchema);

export default PromoBanner;
