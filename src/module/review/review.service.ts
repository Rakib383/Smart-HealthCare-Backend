import status from "http-status";
import AppError from "../../errorHelpers/appError";
import { AppointmentStatus, PaymentStatus, Role } from "../../generated/prisma/enums";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { IQueryParams } from "../../interfaces/query.interface";
import { prisma } from "../../lib/prisma";
import { Prisma, Review } from "../../generated/prisma/client";
import { QueryBuilder } from "../../utils/QueryBuilder";
import { ICreateReviewPayload, IUpdateReviewPayload } from "./review.interface";

const giveReview = async (user: IRequestUser, payload: ICreateReviewPayload) => {

    const patientData = await prisma.patient.findUniqueOrThrow({
        where: {
            userId: user.userId
        }
    })

    const appointmentData = await prisma.appointment.findUniqueOrThrow({
        where: {
            id: payload.appointmentId
        }
    })

    if (appointmentData.paymentStatus !== PaymentStatus.PAID) {
        throw new AppError(status.BAD_REQUEST, "you can only review after payment is done")
    }

    if (appointmentData.status !== AppointmentStatus.COMPLETED) {
        throw new AppError(status.BAD_REQUEST, "you can only review completed appointments")
    }

    const prescription = await prisma.prescription.findUnique({
        where: {
            appointmentId: payload.appointmentId
        }
    })

    if (!prescription) {
        throw new AppError(status.BAD_REQUEST, "you can only review after the doctor provides a prescription")
    }

    if (appointmentData.patientId !== patientData.id) {
        throw new AppError(status.BAD_REQUEST, "you can only review for your own appointments")
    }

    const isReviewed = await prisma.review.findFirst({
        where: {
            appointmentId: payload.appointmentId
        }
    })

    if (isReviewed) {
        throw new AppError(status.BAD_REQUEST, "you have already reviewed for this appointment. you can update your review instead")
    }

    const result = await prisma.$transaction(async (tx) => {
        const review = await tx.review.create({
            data: {
                ...payload,
                patientId: appointmentData.patientId,
                doctorId: appointmentData.doctorId
            }
        })

        const averageRating = await tx.review.aggregate({
            where: {
                doctorId: appointmentData.doctorId
            },
            _avg: {
                rating: true
            }
        })

        await tx.doctor.update({
            where: {
                id: appointmentData.doctorId
            },
            data: {
                averageRating: averageRating._avg.rating as number
            }
        })

        return review
    })

    return result

}

const getAllReviews = async (query: IQueryParams) => {
    const queryBuilder = new QueryBuilder<
        Review,
        Prisma.ReviewWhereInput,
        Prisma.ReviewInclude
    >(prisma.review, query, {
        searchableFields: [
            "id",
            "appointmentId",
            "comment",
            "patient.user.name",
            "patient.user.email",
            "doctor.user.name",
            "doctor.user.email",
        ],
        filterableFields: ["id", "appointmentId", "patientId", "doctorId", "rating"],
    });

    return queryBuilder
        .search()
        .filter()
        .paginate()
        .include({
            doctor: { include: { user: true } },
            patient: { include: { user: true } },
            appointment: {
                include: {
                    schedule: true,
                },
            },
        })
        .sort()
        .execute();
};

const myReviews = async (user: IRequestUser) => {
    const isUserExist = await prisma.user.findUnique({
        where: {
            email: user?.email
        }
    });
    if (!isUserExist) {
        throw new AppError(status.BAD_REQUEST, "Only patients can view their reviews");
    }

    if (isUserExist.role === Role.DOCTOR) {
        const doctorData = await prisma.doctor.findUniqueOrThrow({
            where: {
                userId: user.userId
            }
        });
        return await prisma.review.findMany({
            where: {
                doctorId: doctorData.id
            },
            include: {
                patient: { include: { user: true } },
                doctor: { include: { user: true } },
                appointment: {
                    include: {
                        schedule: true
                    }
                }
            }
        });
    }

    if (isUserExist.role === Role.PATIENT) {
        const patientData = await prisma.patient.findUniqueOrThrow({
            where: {
                userId: user.userId
            }
        });
        return await prisma.review.findMany({
            where: {
                patientId: patientData.id
            },
            include: {
                doctor: { include: { user: true } },
                patient: { include: { user: true } },
                appointment: {
                    include: {
                        schedule: true
                    }
                }
            }
        });
    }
};


const updateReview = async (user: IRequestUser, reviewId: string, payload: IUpdateReviewPayload) => {
    const patientData = await prisma.patient.findUniqueOrThrow({
        where: {
            userId: user.userId
        }
    });
    const reviewData = await prisma.review.findUniqueOrThrow({
        where: {
            id: reviewId
        }
    });
    if (!(patientData.id === reviewData.patientId)) {
        throw new AppError(status.BAD_REQUEST, "This is not your review!")
    }
    const result = await prisma.$transaction(async (tx) => {
        const updatedReview = await tx.review.update({
            where: {
                id: reviewId
            },
            data: {
                ...payload
            }
        });

        const averageRating = await tx.review.aggregate({
            where: {
                doctorId: reviewData.doctorId
            },
            _avg: {
                rating: true
            }
        });

        await tx.doctor.update({
            where: {
                id: updatedReview.doctorId
            },
            data: {
                averageRating: averageRating._avg.rating as number
            }
        })

        return updatedReview;
    });

    return result;
}


const deleteReview = async (user: IRequestUser, reviewId: string) => {
    const patientData = await prisma.patient.findUniqueOrThrow({
        where: {
            userId: user.userId
        }
    });
    const reviewData = await prisma.review.findUniqueOrThrow({
        where: {
            id: reviewId
        }
    });
    if (!(patientData.id === reviewData.patientId)) {
        throw new AppError(status.BAD_REQUEST, "This is not your review!")
    }

    const result = await prisma.$transaction(async (tx) => {
        const deletedReview = await tx.review.delete({
            where: {
                id: reviewId
            }
        });

        const averageRating = await tx.review.aggregate({
            where: {
                doctorId: deletedReview.doctorId
            },
            _avg: {
                rating: true
            }
        });

        await tx.doctor.update({
            where: {
                id: deletedReview.doctorId
            },
            data: {
                averageRating: averageRating._avg.rating as number
            }
        })
        return deletedReview;
    });

    return result;
}

export const ReviewService = {
    giveReview,
    getAllReviews,
    myReviews,
    updateReview,
    deleteReview
}