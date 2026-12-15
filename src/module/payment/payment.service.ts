/* eslint-disable @typescript-eslint/no-explicit-any */
import Stripe from "stripe";
import { PaymentStatus } from "../../generated/prisma/enums";
import { Prisma } from "../../generated/prisma/client";
import status from "http-status";
import AppError from "../../errorHelpers/appError";
import { uploadFileToCloudinary } from "../../config/cloudinary.config";
import { stripe } from "../../config/stripe.config";
import { prisma } from "../../lib/prisma";
import { IQueryParams } from "../../interfaces/query.interface";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { sendEmail } from "../../utils/email";
import { generateInvoicePdf } from "./payment.utils";

const getAllPayments = async (query: IQueryParams) => {
    const page = Number(query.page ?? "1");
    const limit = Number(query.limit ?? "10");
    const isPaymentStatus = (value: string): value is PaymentStatus =>
        value === PaymentStatus.PAID || value === PaymentStatus.UNPAID;

    if (!Number.isInteger(page) || page < 1) {
        throw new AppError(status.BAD_REQUEST, "Page must be a positive integer.");
    }

    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AppError(status.BAD_REQUEST, "Limit must be an integer between 1 and 100.");
    }

    if (query.status && !isPaymentStatus(query.status)) {
        throw new AppError(status.BAD_REQUEST, "Status must be PAID or UNPAID.");
    }

    const paymentStatus = query.status && isPaymentStatus(query.status) ? query.status : undefined;
    if (query.searchTerm !== undefined && (typeof query.searchTerm !== "string" || query.searchTerm.length > 100)) {
        throw new AppError(status.BAD_REQUEST, "Search term must be a string of 100 characters or fewer.");
    }

    const searchTerm = query.searchTerm?.trim();
    const textFilter = searchTerm
        ? { contains: searchTerm, mode: "insensitive" as const }
        : undefined;
    const where: Prisma.PaymentWhereInput = {
        ...(paymentStatus ? { status: paymentStatus } : {}),
        ...(textFilter ? {
            OR: [
                { id: textFilter },
                { transactionId: textFilter },
                { appointmentId: textFilter },
                { appointment: { is: { patient: { is: { user: { is: { name: textFilter } } } } } } },
                { appointment: { is: { patient: { is: { user: { is: { email: textFilter } } } } } } },
                { appointment: { is: { doctor: { is: { user: { is: { name: textFilter } } } } } } },
                { appointment: { is: { doctor: { is: { user: { is: { email: textFilter } } } } } } },
            ],
        } : {}),
    };

    const [total, data] = await Promise.all([
        prisma.payment.count({ where }),
        prisma.payment.findMany({
            where,
            skip: (page - 1) * limit,
            take: limit,
            orderBy: { createdAt: "desc" },
            include: {
                appointment: {
                    include: {
                        doctor: {
                            select: {
                                id: true,
                                userId: true,
                                user: { select: { name: true, email: true, image: true, deletedAt: true } },
                            },
                        },
                        patient: {
                            select: {
                                id: true,
                                userId: true,
                                user: { select: { name: true, email: true, image: true, deletedAt: true } },
                            },
                        },
                        schedule: {
                            select: { startDateTime: true, endDateTime: true },
                        },
                    },
                },
            },
        }),
    ]);

    return {
        data,
        meta: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
        },
    };
};

const verifyCheckoutSession = async (
    payload: { appointmentId: string; sessionId?: string; paymentId?: string },
    user: IRequestUser
) => {
    const patient = await prisma.patient.findUnique({
        where: { userId: user.userId },
        select: { id: true },
    });

    if (!patient) {
        throw new AppError(status.NOT_FOUND, "Patient not found.");
    }

    const appointment = await prisma.appointment.findFirst({
        where: {
            id: payload.appointmentId,
            patientId: patient.id,
        },
        include: { payment: true },
    });

    const payment = appointment?.payment;
    if (!appointment || !payment) {
        throw new AppError(status.NOT_FOUND, "Appointment payment not found.");
    }

    if (payload.paymentId && payload.paymentId !== payment.id) {
        throw new AppError(status.FORBIDDEN, "Payment does not match this appointment.");
    }

    const session = payload.sessionId
        ? await stripe.checkout.sessions.retrieve(payload.sessionId)
        : (await stripe.checkout.sessions.list({
            limit: 100,
            status: "complete",
            created: {
                gte: Math.floor(appointment.createdAt.getTime() / 1000),
            },
        })).data.find((checkoutSession) =>
            checkoutSession.metadata?.appointmentId === appointment.id
            && checkoutSession.metadata?.paymentId === payment.id
        );

    if (!session) {
        return {
            id: appointment.id,
            paymentStatus: appointment.paymentStatus,
        };
    }

    if (
        session.metadata?.appointmentId !== appointment.id
        || session.metadata?.paymentId !== payment.id
        || session.mode !== "payment"
    ) {
        throw new AppError(status.FORBIDDEN, "Checkout session does not match this appointment.");
    }

    if (session.status !== "complete" || session.payment_status !== "paid") {
        return {
            id: appointment.id,
            paymentStatus: appointment.paymentStatus,
        };
    }

    return prisma.$transaction(async (tx) => {
        await tx.payment.update({
            where: { id: payment.id },
            data: { status: PaymentStatus.PAID },
        });

        return tx.appointment.update({
            where: { id: appointment.id },
            data: { paymentStatus: PaymentStatus.PAID },
            select: { id: true, paymentStatus: true },
        });
    });
};

const handlerStripeWebhookEvent = async (event: Stripe.Event) => {

    const existingPayment = await prisma.payment.findFirst({
        where: {
            stripeEventId: event.id
        }
    })

    if (existingPayment) {
        console.log(`Event ${event.id} already processed. Skipping`);
        return { message: `Event ${event.id} already processed. Skipping` }
    }

    switch (event.type) {
        case "checkout.session.completed": {
            const session = event.data.object as any;

            const appointmentId = session.metadata?.appointmentId;
            const paymentId = session.metadata?.paymentId;

            if (!appointmentId || !paymentId) {
                console.error("⚠️ Missing metadata in webhook event");
                return { message: "Missing metadata" };
            }

            // Verify appointment exists with related data
            const appointment = await prisma.appointment.findUnique({
                where: { id: appointmentId },
                include: {
                    patient: { include: { user: true } },
                    doctor: { include: { user: true } },
                    schedule: true,
                    payment: true
                }
            });

            if (!appointment) {
                console.error(`⚠️ Appointment ${appointmentId} not found. Payment may be for expired appointment.`);
                return { message: "Appointment not found" };
            }
            let pdfBuffer: Buffer | null = null;

            // Update both appointment and payment in a transaction
            const result = await prisma.$transaction(async (tx) => {
                const updatedAppointment = await tx.appointment.update({
                    where: {
                        id: appointmentId
                    },
                    data: {
                        paymentStatus: session.payment_status === "paid" ? PaymentStatus.PAID : PaymentStatus.UNPAID
                    }
                });

                let invoiceUrl = null;


                // If payment is successful, generate and upload invoice
                if (session.payment_status === "paid") {
                    try {
                        // Generate invoice PDF
                        pdfBuffer = await generateInvoicePdf({
                            invoiceId: appointment.payment?.id || paymentId,
                            patientName: appointment.patient.user.name,
                            patientEmail: appointment.patient.user.email,
                            doctorName: appointment.doctor.user.name,
                            appointmentDate: appointment.schedule.startDateTime.toString(),
                            amount: appointment.payment?.amount || 0,
                            transactionId: appointment.payment?.transactionId || "",
                            paymentDate: new Date().toISOString()
                        });

                        // Upload PDF to Cloudinary
                        const cloudinaryResponse = await uploadFileToCloudinary(
                            pdfBuffer,
                            `ph-healthcare/invoices/invoice-${paymentId}-${Date.now()}.pdf`
                        );

                        invoiceUrl = cloudinaryResponse?.secure_url;

                        console.log(`✅ Invoice PDF generated and uploaded for payment ${paymentId}`);
                    } catch (pdfError) {
                        console.error("❌ Error generating/uploading invoice PDF:", pdfError);
                        // Continue with payment update even if PDF generation fails
                    }
                }

                const updatedPayment = await tx.payment.update({
                    where: {
                        id: paymentId
                    },
                    data: {
                        status: session.payment_status === "paid" ? PaymentStatus.PAID : PaymentStatus.UNPAID,
                        paymentGatewayData: session,
                        invoiceUrl: invoiceUrl, // Store invoice URL
                        stripeEventId: event.id // Store event ID for idempotency
                    }
                });

                return { updatedAppointment, updatedPayment, invoiceUrl };
            });

            // Send invoice email to patient (outside transaction to avoid blocking payment update)
            if (session.payment_status === "paid" && result.invoiceUrl) {
                try {
                    await sendEmail({
                        to: appointment.patient.user.email,
                        subject: `Payment Confirmation & Invoice - Appointment with ${appointment.doctor.user.name}`,
                        templateName: "invoice",
                        templateData: {
                            patientName: appointment.patient.user.name,
                            invoiceId: appointment.payment?.id || paymentId,
                            transactionId: appointment.payment?.transactionId || "",
                            paymentDate: new Date().toLocaleDateString(),
                            doctorName: appointment.doctor.user.name,
                            appointmentDate: new Date(appointment.schedule.startDateTime).toLocaleDateString(),
                            amount: appointment.payment?.amount || 0,
                            invoiceUrl: result.invoiceUrl
                        },
                        attachments: [
                            {
                                filename: `Invoice-${paymentId}.pdf`,
                                content: pdfBuffer || Buffer.from(""), // Attach PDF if generated, else empty buffer
                                contentType: 'application/pdf'
                            }
                        ]
                    });

                    console.log(`✅ Invoice email sent to ${appointment.patient.user.email}`);
                } catch (emailError) {
                    console.error("❌ Error sending invoice email:", emailError);
                    // Log but don't fail the payment if email fails
                }
            }

            console.log(`✅ Payment ${session.payment_status} for appointment ${appointmentId}`);
            break;
        }

        case "checkout.session.expired": {
            const session = event.data.object

            console.log(`Checkout session ${session.id} expired. Marking associated payment as failed.`);
            break;

        }
        case "payment_intent.payment_failed": {
            const session = event.data.object

            console.log(`Payment intent ${session.id} failed. Marking associated payment as failed.`);
            break;
        }
        default:
            console.log(`Unhandled event type ${event.type}`);
    }

    return { message: `Webhook Event ${event.id} processed successfully` }
}

export const PaymentService = {
    getAllPayments,
    verifyCheckoutSession,
    handlerStripeWebhookEvent
}