import status from "http-status";
import AppError from "../../errorHelpers/appError";
import { Role, Specialty } from "../../generated/prisma/client";
import { auth } from "../../lib/auth";
import { prisma } from "../../lib/prisma";
import { ICreateDoctorPayload, IUpdateMyProfilePayload } from "./user.interface";
import { IRequestUser } from "../../interfaces/requestUser.interface";


const createDoctor = async (payload:ICreateDoctorPayload) => {

    const specialties: Specialty[] = []

    for (const specialtyId of payload.specialties) {

        const specialty = await prisma.specialty.findUnique({
            where:{
                id:specialtyId
            }
        })

        if (!specialty) {
            throw new AppError(status.NOT_FOUND,`specialty with id ${specialtyId} not found`);
        }

        specialties.push(specialty)
    }

    const userExists = await prisma.user.findUnique({
        where:{
            email:payload.doctor. email
        }
    })

    if (userExists) {
        throw new AppError(status.CONFLICT,"user with this email already exists")

    }

    const userData = await auth.api.signUpEmail({
        body:{
            email:payload.doctor.email,
            password:payload.password,
            role:Role.DOCTOR,
            name:payload.doctor.name,
            needPasswordChange:true,
        }
    })

    try {

      const doctor = await prisma.$transaction(async (tx) => {
            const { profilePhoto } = payload.doctor;

            if (profilePhoto) {
                await tx.user.update({
                    where: { id: userData.user.id },
                    data: { image: profilePhoto },
                });
            }

            const doctorData = await tx.doctor.create({
                data:{
                    userId:userData.user.id,
                    contactNumber: payload.doctor.contactNumber,
                    address: payload.doctor.address,
                    registrationNumber: payload.doctor.registrationNumber,
                    experience: payload.doctor.experience,
                    gender: payload.doctor.gender,
                    appointmentFee: payload.doctor.appointmentFee,
                    qualification: payload.doctor.qualification,
                    currentWorkingPlace: payload.doctor.currentWorkingPlace,
                    designation: payload.doctor.designation,
                }

            })

            const doctorSpecialtyData = specialties.map((specialty) => {
                return {
                    doctorId: doctorData.id,
                    specialtyId:specialty.id
                }
            })

            await tx.doctorSpecialty.createMany({
                data:doctorSpecialtyData
            })

            const doctor = await tx.doctor.findUnique({
                where:{
                    id: doctorData.id
                },
                select:{
                    id:true,
                    userId:true,
                    contactNumber:true,
                    address:true,
                    registrationNumber:true,
                    experience:true,
                    gender:true,
                    appointmentFee:true,
                    qualification:true,
                    currentWorkingPlace:true,
                    designation:true,
                    updatedAt:true,
                    createdAt:true,
                    user:{
                        select:{
                            id:true,
                            email:true,
                            name:true,
                            role:true,
                            status:true,
                            emailVerified:true,
                            image:true,
                            deletedAt:true,
                            createdAt:true,
                            updatedAt:true

                        }
                    },
                    specialties:{
                        select:{
                            specialty:{
                                select:{
                                    title:true,
                                    id:true
                                }
                            }
                        }
                    }

                }
                
            })

            return doctor

           
        })

        return doctor
        
    } catch (error) {

        console.log(error);

        await prisma.user.delete({
            where:{
                id:userData.user.id
            }
        })
        
    }


}

const updateMyProfile = async (
    user: IRequestUser,
    payload: IUpdateMyProfilePayload,
    profilePhoto?: string,
) => {
    return prisma.$transaction(async (tx) => {
        const currentUser = await tx.user.findUnique({
            where: { id: user.userId },
            select: {
                id: true,
                role: true,
                image: true,
                patient: { select: { id: true } },
                doctor: { select: { id: true } },
                admin: { select: { id: true } },
            },
        });

        if (!currentUser) {
            throw new AppError(status.NOT_FOUND, "User profile not found");
        }

        const updatedUser = await tx.user.update({
            where: { id: currentUser.id },
            data: {
                name: payload.name,
                ...(profilePhoto ? { image: profilePhoto } : {}),
            },
            select: {
                name: true,
                role: true,
                image: true,
            },
        });

        const profileData = {
            ...(payload.contactNumber !== undefined ? { contactNumber: payload.contactNumber } : {}),
            ...(payload.address !== undefined ? { address: payload.address } : {}),
        };

        let updatedProfile: {
            contactNumber: string | null;
            address: string | null;
        };

        switch (currentUser.role) {
            case Role.PATIENT:
                if (!currentUser.patient) {
                    throw new AppError(status.NOT_FOUND, "Patient profile not found");
                }
                updatedProfile = await tx.patient.update({
                    where: { userId: currentUser.id },
                    data: profileData,
                    select: { contactNumber: true, address: true },
                });
                break;
            case Role.DOCTOR:
                if (!currentUser.doctor) {
                    throw new AppError(status.NOT_FOUND, "Doctor profile not found");
                }
                updatedProfile = await tx.doctor.update({
                    where: { userId: currentUser.id },
                    data: profileData,
                    select: { contactNumber: true, address: true },
                });
                break;
            case Role.ADMIN:
            case Role.SUPER_ADMIN:
                if (!currentUser.admin) {
                    throw new AppError(status.NOT_FOUND, "Admin profile not found");
                }
                updatedProfile = await tx.admin.update({
                    where: { userId: currentUser.id },
                    data: profileData,
                    select: { contactNumber: true, address: true },
                });
                break;
            default:
                throw new AppError(status.FORBIDDEN, "This account cannot update a profile");
        }

        return {
            ...updatedUser,
            contactNumber: updatedProfile.contactNumber,
            address: updatedProfile.address,
        };
    });
};



export const userServices = {
    createDoctor,
    updateMyProfile,

}