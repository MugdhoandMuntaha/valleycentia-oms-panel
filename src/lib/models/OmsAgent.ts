import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IOmsAgent extends Document {
    userId: mongoose.Types.ObjectId;
    name: string;
    email: string;
    username?: string | null;
    post?: string | null;
    active: boolean;
    capacity: number;
    lastAssignedAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

const OmsAgentSchema = new Schema<IOmsAgent>(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            unique: true,
            index: true,
        },
        name: {
            type: String,
            required: true,
            trim: true,
        },
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },
        username: {
            type: String,
            default: null,
            trim: true,
            lowercase: true,
        },
        post: {
            type: String,
            default: null,
            trim: true,
        },
        active: {
            type: Boolean,
            default: true,
            index: true,
        },
        capacity: {
            type: Number,
            default: 50,
        },
        lastAssignedAt: {
            type: Date,
            default: Date.now,
            index: true,
        },
    },
    { timestamps: true }
);

OmsAgentSchema.index({ active: 1, lastAssignedAt: 1 });

const existingAgentModel = mongoose.models.OmsAgent as Model<IOmsAgent> | undefined;
if (
    existingAgentModel &&
    (!existingAgentModel.schema.path('username') || !existingAgentModel.schema.path('post'))
) {
    mongoose.deleteModel('OmsAgent');
}

const OmsAgent: Model<IOmsAgent> =
    mongoose.models.OmsAgent ||
    mongoose.model<IOmsAgent>('OmsAgent', OmsAgentSchema);

export default OmsAgent;
