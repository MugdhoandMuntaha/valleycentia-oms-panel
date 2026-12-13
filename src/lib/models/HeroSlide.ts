import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IHeroSlide extends Document {
    _id: mongoose.Types.ObjectId;
    title: string;
    subtitle: string | null;
    ctaText: string | null;
    ctaLink: string | null;
    imageUrl: string | null;
    mobileImageUrl: string | null;
    videoUrl: string | null;
    videoPosterUrl: string | null;
    mobileVideoUrl: string | null;
    imageAlt: string | null;
    backgroundColor: string | null;
    textColor: string;
    isActive: boolean;
    sortOrder: number;
    startsAt: Date | null;
    expiresAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

const HeroSlideSchema = new Schema<IHeroSlide>(
    {
        title: { type: String, required: true },
        subtitle: { type: String, default: null },
        ctaText: { type: String, default: null },
        ctaLink: { type: String, default: null },
        imageUrl: { type: String, default: null },
        mobileImageUrl: { type: String, default: null },
        videoUrl: { type: String, default: null },
        videoPosterUrl: { type: String, default: null },
        mobileVideoUrl: { type: String, default: null },
        imageAlt: { type: String, default: null },
        backgroundColor: { type: String, default: null },
        textColor: { type: String, default: '#ffffff' },
        isActive: { type: Boolean, default: true },
        sortOrder: { type: Number, default: 0 },
        startsAt: { type: Date, default: null },
        expiresAt: { type: Date, default: null },
    },
    { timestamps: true }
);

HeroSlideSchema.pre('validate', function () {
    const normalize = (v: string | null | undefined) => {
        if (typeof v !== 'string') return null;
        const trimmed = v.trim();
        return trimmed.length > 0 ? trimmed : null;
    };
    this.imageUrl = normalize(this.imageUrl);
    this.mobileImageUrl = normalize(this.mobileImageUrl);
    this.videoUrl = normalize(this.videoUrl);
    this.videoPosterUrl = normalize(this.videoPosterUrl);
    this.mobileVideoUrl = normalize(this.mobileVideoUrl);

    if (!this.imageUrl && !this.mobileImageUrl && !this.videoUrl && !this.mobileVideoUrl) {
        this.invalidate('imageUrl', 'Add an image or a video.');
    }
});

HeroSlideSchema.index({ isActive: 1, sortOrder: 1 });

const HeroSlide: Model<IHeroSlide> = mongoose.models.HeroSlide || mongoose.model<IHeroSlide>('HeroSlide', HeroSlideSchema);
export default HeroSlide;
