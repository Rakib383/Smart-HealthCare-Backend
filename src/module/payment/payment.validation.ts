import { z } from "zod";

const verifyCheckoutSessionSchema = z.object({
    appointmentId: z.string().uuid(),
    sessionId: z.string().min(1).optional(),
    paymentId: z.string().uuid().optional(),
});

export const PaymentValidation = {
    verifyCheckoutSessionSchema,
};