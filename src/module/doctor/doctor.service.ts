import status from "http-status"
import AppError from "../../errorHelpers/appError"
import { prisma } from "../../lib/prisma"
import { IUpdateDoctorPayload } from "./doctor.interface"
import { UserStatus } from "../../generated/prisma/enums"
import { IQueryParams } from "../../interfaces/query.interface"
import { QueryBuilder } from "../../utils/QueryBuilder"
import { doctorFilterableFields, doctorIncludeConfig, doctorSearchableFields } from "./doctor.constant"
import { Doctor, Prisma } from "../../generated/prisma/client"


const getAllDoctors = async (query: IQueryParams) => {

    const queryBuilder = new QueryBuilder<Doctor, Prisma.DoctorWhereInput, Prisma.DoctorInclude>(prisma.doctor, query, {
        searchableFields: doctorSearchableFields,
        filterableFields: doctorFilterableFields,
        arrayRelationPaths: ["specialties"],
        fieldAliases: {
            name: "user.name",
            email: "user.email",
            profilePhoto: "user.image",
        },
    })

    const result = await queryBuilder
        .search()
        .filter()
        .where({
            user: { deletedAt: null }
        })
        .include({
            user: true,
            specialties: {
                include: {
                    specialty: true
                }
            }
        })
        .paginate()
        .sort()
        .fields()
        .execute()

    return result
}

const getDoctorById = async (id: string) => {
    const doctor = await prisma.doctor.findUnique({
        where: {
            id,
            user: { deletedAt: null },
        },
        include: {
            user: true,
            specialties: {
                include: {
                    specialty: true
                }
            },
            reviews: true
        }
    })
    return doctor;
}


const updateDoctor = async (id: string, payload: IUpdateDoctorPayload) => {
    const isDoctorExist = await prisma.doctor.findUnique({
        where: {
            id,
        }
    })

    if (!isDoctorExist) {
        throw new AppError(status.NOT_FOUND, "Doctor not found");
    }

    const { doctor: doctorData, specialties } = payload;

    await prisma.$transaction(async (tx) => {
        if (doctorData) {
            const { name, profilePhoto, ...doctorFields } = doctorData;

            await tx.doctor.update({
                where: {
                    id,
                },
                data: {
                    ...doctorFields,
                }
            })

            if (profilePhoto !== undefined) {
                await tx.user.update({
                    where: { id: isDoctorExist.userId },
                    data: {
                        ...(name ? { name } : {}),
                        image: profilePhoto,
                    },
                });
            } else if (name) {
                await tx.user.update({
                    where: { id: isDoctorExist.userId },
                    data: { name },
                });
            }
        }

        if (specialties && specialties.length > 0) {
            for (const specialty of specialties) {
                const { specialtyId, shouldDelete } = specialty;
                if (shouldDelete) {
                    await tx.doctorSpecialty.delete({
                        where: {
                            doctorId_specialtyId: {
                                doctorId: id,
                                specialtyId,
                            }
                        }
                    })
                } else {
                    await tx.doctorSpecialty.upsert({
                        where: {
                            doctorId_specialtyId: {
                                doctorId: id,
                                specialtyId,
                            }
                        },
                        create: {
                            doctorId: id,
                            specialtyId,
                        },
                        update: {}
                    })
                }
            }
        }
    })

    const doctor = await getDoctorById(id);

    return doctor;
}

//soft delete
const deleteDoctor = async (id: string) => {
    const isDoctorExist = await prisma.doctor.findUnique({
        where: { id },
        include: { user: true }
    })

    if (!isDoctorExist) {
        throw new AppError(status.NOT_FOUND, "Doctor not found");
    }

    await prisma.$transaction(async (tx) => {
        await tx.user.update({
            where: { id: isDoctorExist.userId },
            data: {
                deletedAt: new Date(),
                status: UserStatus.DELETED // Optional: you may also want to block the user
            },
        })

        await tx.session.deleteMany({
            where: { userId: isDoctorExist.userId }
        })

        await tx.doctorSpecialty.deleteMany({
            where: { doctorId: id }
        })
    })

    return { message: "Doctor deleted successfully" };
}



export const DoctorServices = {
    getAllDoctors,
    getDoctorById,
    updateDoctor,
    deleteDoctor,
}