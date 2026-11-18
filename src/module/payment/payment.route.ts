import { Router } from "express";
import { Role } from "../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../shared/validateRequest";
import { PaymentController } from "./payment.controller";
import { PaymentValidation } from "./payment.validation";

export const paymentRoutes = Router()

paymentRoutes.post(
    "/verify-checkout-session",
    checkAuth(Role.PATIENT),
    validateRequest(PaymentValidation.verifyCheckoutSessionSchema),
    PaymentController.verifyCheckoutSession,
)
paymentRoutes.get("/", checkAuth(Role.ADMIN, Role.SUPER_ADMIN), PaymentController.getAllPayments)

