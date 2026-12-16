/* eslint-disable @typescript-eslint/no-explicit-any */
import status from "http-status";
import { ICreatePrescriptionPayload } from "./prescription.interface";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import AppError from "../../errorHelpers/appError";
import { deleteFileFromCloudinary, uploadFileToCloudinary } from "../../config/cloudinary.config";
import { sendEmail } from "../../utils/email";
import { Role } from "../../generated/prisma/enums";
import { Prisma, Prescription } from "../../generated/prisma/client";
import { generatePrescriptionPDF } from "./prescription.utils";
import { IQueryParams } from "../../interfaces/query.interface";
import { QueryBuilder } from "../../utils/QueryBuilder";


const givePrescription = async (user: IRequestUser, payload: ICreatePrescriptionPayload) => {
    const doctorData = await prisma.doctor.findUniqueOrThrow({
        where: {
            userId: user.userId
        },
        include: { user: true },
    });

    const appointmentData = await prisma.appointment.findUniqueOrThrow({
        where: {
            id: payload.appointmentId
        },
        include: {
            patient: { include: { user: true } },
            doctor: {
                include: {
                    user: true,
                    specialties: {
                        include: {
                            specialty: true
                        }
                    },
                }
            },
            schedule: {
                include: {
                    doctorSchedules: true
                }
            },
        }
    });

    if (appointmentData.doctorId !== doctorData.id) {
        throw new AppError(status.BAD_REQUEST, "You can only give prescription for your own appointments");
    }

    const isAlreadyPrescribed = await prisma.prescription.findFirst({
        where: {
            appointmentId: payload.appointmentId
        }
    });

    if (isAlreadyPrescribed) {
        throw new AppError(status.BAD_REQUEST, "You have already given prescription for this appointment. You can update the prescription instead.");
    }

    const followUpDate = new Date(payload.followUpDate);



    const result = await prisma.$transaction(async (tx) => {
        const result = await tx.prescription.create({
            data: {
                ...payload,
                followUpDate,
                doctorId: appointmentData.doctorId,
                patientId: appointmentData.patientId,
            }
        });

        const pdfBuffer = await generatePrescriptionPDF({
            doctorName: doctorData.user.name,
            patientName: appointmentData.patient.user.name,
            appointmentDate: appointmentData.schedule.startDateTime,
            instructions: payload.instructions,
            followUpDate,
            doctorEmail: doctorData.user.email,
            patientEmail: appointmentData.patient.user.email,
            prescriptionId: result.id,
            createdAt: new Date(),
        });

        const fileName = `Prescription-${Date.now()}.pdf`;
        const uploadedFile = await uploadFileToCloudinary(pdfBuffer, fileName);
        const pdfUrl = uploadedFile.secure_url;

        const updatedPrescription = await tx.prescription.update({
            where: {
                id: result.id
            },
            data: {
                pdfUrl
            }
        });

        try {
            const patient = appointmentData.patient;
            const doctor = appointmentData.doctor;

            await sendEmail({
                to: patient.user.email,
                subject: `You have received a new prescription from Dr. ${doctor.user.name}`,
                templateName: "prescription",
                templateData: {
                    doctorName: doctor.user.name,
                    patientName: patient.user.name,
                    specialization: doctor.specialties
                        .map((doctorSpecialty) => doctorSpecialty.specialty.title)
                        .filter(Boolean)
                        .join(", ") || doctor.designation || "Healthcare Provider",
                    appointmentDate: new Date(appointmentData.schedule.startDateTime).toLocaleString(),
                    issuedDate: new Date().toLocaleDateString(),
                    prescriptionId: result.id,
                    instructions: payload.instructions,
                    followUpDate: followUpDate.toLocaleDateString(),
                    pdfUrl: pdfUrl
                },
                attachments: [
                    {
                        filename: fileName,
                        content: pdfBuffer,
                        contentType: 'application/pdf'
                    }
                ]
            })
        } catch (error) {
            console.log("Failed To send email notification for prescription", error);
        }

        return updatedPrescription;
    }, {
        maxWait: 15000,
        timeout: 20000,
    });

    return result;

};

const myPrescriptions = async (user: IRequestUser) => {
    const isUserExists = await prisma.user.findUnique({
        where: {
            email: user?.email
        }
    });

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND, "User not found");
    }

    if (isUserExists.role === Role.DOCTOR) {
        const prescriptions = await prisma.prescription.findMany({
            where: {
                doctor: {
                    user: { email: user.email }
                }
            },
            include: {
                patient: { include: { user: true } },
                doctor: {
                    include: {
                        user: true,
                        specialties: {
                            include: {
                                specialty: true
                            }
                        }
                    }
                },
                appointment: {
                    include: {
                        schedule: true
                    }
                },
            }
        });
        return prescriptions;
    }

    if (isUserExists.role === Role.PATIENT) {
        const prescriptions = await prisma.prescription.findMany({
            where: {
                patient: {
                    user: { email: user.email }
                }
            },
            include: {
                patient: { include: { user: true } },
                doctor: {
                    include: {
                        user: true,
                        specialties: {
                            include: {
                                specialty: true
                            }
                        }
                    }
                },
                appointment: {
                    include: {
                        schedule: true
                    }
                },
            }
        });
        return prescriptions;
    }


};

const getAllPrescriptions = async (query: IQueryParams) => {
    const queryBuilder = new QueryBuilder<
        Prescription,
        Prisma.PrescriptionWhereInput,
        Prisma.PrescriptionInclude
    >(prisma.prescription, query, {
        searchableFields: [
            "id",
            "appointmentId",
            "instructions",
            "patient.user.name",
            "patient.user.email",
            "doctor.user.name",
            "doctor.user.email",
        ],
        filterableFields: ["id", "appointmentId", "patientId", "doctorId"],
    });

    return queryBuilder
        .search()
        .filter()
        .paginate()
        .include({
            patient: { include: { user: true } },
            doctor: { include: { user: true } },
            appointment: {
                include: {
                    schedule: true,
                },
            },
        })
        .sort()
        .execute();
};

const updatePrescription = async (user: IRequestUser, prescriptionId: string, payload: any) => {
    // Verify user exists
    const isUserExists = await prisma.user.findUnique({
        where: {
            email: user?.email
        }
    });

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND, "User not found");
    }

    // Fetch current prescription data
    const prescriptionData = await prisma.prescription.findUniqueOrThrow({
        where: {
            id: prescriptionId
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

    // Verify the user is the doctor for this prescription
    if (!(user?.email === prescriptionData.doctor.user.email)) {
        throw new AppError(status.BAD_REQUEST, "This is not your prescription!")
    }

    // Prepare updated data
    const updatedInstructions = payload.instructions || prescriptionData.instructions;
    const updatedFollowUpDate = payload.followUpDate
        ? new Date(payload.followUpDate)
        : prescriptionData.followUpDate;

    // Step 1: Generate new PDF with updated data
    const pdfBuffer = await generatePrescriptionPDF({
        doctorName: prescriptionData.doctor.user.name,
        doctorEmail: prescriptionData.doctor.user.email,
        patientName: prescriptionData.patient.user.name,
        patientEmail: prescriptionData.patient.user.email,
        appointmentDate: prescriptionData.appointment.schedule.startDateTime,
        instructions: updatedInstructions,
        followUpDate: updatedFollowUpDate,
        prescriptionId: prescriptionData.id,
        createdAt: prescriptionData.createdAt,
    });

    // Step 2: Upload new PDF to Cloudinary
    const fileName = `prescription-updated-${Date.now()}.pdf`;
    const uploadedFile = await uploadFileToCloudinary(pdfBuffer, fileName);
    const newPdfUrl = uploadedFile.secure_url;

    // Step 3: Delete old PDF from Cloudinary if it exists
    if (prescriptionData.pdfUrl) {
        try {
            await deleteFileFromCloudinary(prescriptionData.pdfUrl);
        } catch (deleteError) {
            // Log but don't fail
            console.error("Failed to delete old PDF from Cloudinary:", deleteError);
        }
    }

    // Step 4: Update prescription in database
    const result = await prisma.prescription.update({
        where: {
            id: prescriptionId
        },
        data: {
            instructions: updatedInstructions,
            followUpDate: updatedFollowUpDate,
            pdfUrl: newPdfUrl
        },
        include: {
            patient: { include: { user: true } },
            doctor: {
                include: {
                    user: true,
                    specialties: {
                        include: {
                            specialty: true
                        }
                    }
                }
            },
            appointment: {
                include: {
                    schedule: true
                }
            },

        }
    });

    // Step 5: Send updated prescription email to patient
    try {
        await sendEmail({
            to: result.patient.user.email,
            subject: `Your Prescription has been Updated by ${result.doctor.user.name}`,
            templateName: "prescription",
            templateData: {
                patientName: result.patient.user.name,
                doctorName: result.doctor.user.name,
                specialization: result.doctor.specialties
                    .map((doctorSpecialty) => doctorSpecialty.specialty.title)
                    .filter(Boolean)
                    .join(", ") || result.doctor.designation || "Healthcare Provider",
                prescriptionId: result.id,
                appointmentDate: new Date(result.appointment.schedule.startDateTime).toLocaleString(),
                issuedDate: new Date(result.createdAt).toLocaleDateString(),
                followUpDate: new Date(result.followUpDate).toLocaleDateString(),
                instructions: result.instructions,
                pdfUrl: newPdfUrl
            },
            attachments: [
                {
                    filename: `Prescription-${result.id}.pdf`,
                    content: pdfBuffer,
                    contentType: "application/pdf"
                }
            ]
        });
    } catch (emailError) {
        // Log email error but don't fail the prescription update
        console.error("Failed to send updated prescription email:", emailError);
    }

    return result;
};

const deletePrescription = async (user: IRequestUser, prescriptionId: string): Promise<void> => {
    // Verify user exists
    const isUserExists = await prisma.user.findUnique({
        where: {
            email: user?.email
        }
    });

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND, "User not found");
    }

    // Fetch prescription data
    const prescriptionData = await prisma.prescription.findUniqueOrThrow({
        where: {
            id: prescriptionId
        },
        include: {
            doctor: { include: { user: true } }
        }
    });

    // Verify the user is the doctor for this prescription
    if (!(user?.email === prescriptionData.doctor.user.email)) {
        throw new AppError(status.BAD_REQUEST, "This is not your prescription!")
    }

    // Delete PDF from Cloudinary if it exists
    if (prescriptionData.pdfUrl) {
        try {
            await deleteFileFromCloudinary(prescriptionData.pdfUrl);
        } catch (deleteError) {
            // Log but don't fail - still delete from database
            console.error("Failed to delete PDF from Cloudinary:", deleteError);
        }
    }

    // Delete prescription from database
    await prisma.prescription.delete({
        where: {
            id: prescriptionId
        }
    });
}


export const PrescriptionService = {
    givePrescription,
    myPrescriptions,
    getAllPrescriptions,
    updatePrescription,
    deletePrescription
}