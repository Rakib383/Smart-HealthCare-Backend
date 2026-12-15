import status from "http-status";
import AppError from "../../errorHelpers/appError";
import { UserStatus } from "../../generated/prisma/client";
import { auth } from "../../lib/auth";
import { prisma } from "../../lib/prisma";
import { tokenUtils } from "../../utils/token";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { jwtUtils } from "../../utils/jwt";
import { envVars } from "../../config/env";
import { JwtPayload } from "jsonwebtoken";
import ms, { StringValue } from "ms";
import { IChangePasswordPayload, ILoginUserPayload, IRegisterPatientPayload } from "./auth.interface";



const registerPatient = async (payload: IRegisterPatientPayload) => {
    const { name, email, password } = payload

    const data = await auth.api.signUpEmail({
        body: {
            name,
            email,
            password
        }
    })

    if (!data.user) {

        throw new AppError(status.BAD_REQUEST, "failed to register patient")

    }

    try {

        const patient = await prisma.$transaction(async (tx) => {

            const patientTx = await tx.patient.create({
                data: {
                    userId: data.user.id,
                },
                include: { user: true },
            })

            return patientTx
        })

        const accessToken = tokenUtils.getAccessToken({
            userId: data.user.id,
            role: data.user.role,
            name: data.user.name,
            email: data.user.email,
            status: data.user.status,
            isDeleted: Boolean(data.user.deletedAt),
            emailVerified: data.user.emailVerified
        })

        const refreshToken = tokenUtils.getRefreshToken({
            userId: data.user.id,
            role: data.user.role,
            name: data.user.name,
            email: data.user.email,
            status: data.user.status,
            isDeleted: Boolean(data.user.deletedAt),
            emailVerified: data.user.emailVerified
        })


        return {
            ...data,
            user: {
                ...data.user,
                isDeleted: Boolean(data.user.deletedAt),
            },
            accessToken,
            refreshToken,
            patient
        }

    } catch (error) {


        console.log(error);

        await prisma.user.delete({
            where: {
                id: data.user.id
            }
        })

        throw error;
    }


}



const loginUser = async (payload: ILoginUserPayload) => {
    const { email, password } = payload

    const data = await auth.api.signInEmail({
        body: {
            email,
            password
        }
    })

    if (data.user.status === UserStatus.BLOCKED) {

        throw new AppError(status.FORBIDDEN, "User is blocked")
    }

    if (data.user.deletedAt || data.user.status === UserStatus.DELETED) {
        throw new AppError(status.NOT_FOUND, "User is deleted")

    }



    const accessToken = tokenUtils.getAccessToken({
        userId: data.user.id,
        role: data.user.role,
        name: data.user.name,
        email: data.user.email,
        status: data.user.status,
        isDeleted: Boolean(data.user.deletedAt),
        emailVerified: data.user.emailVerified
    })

    const refreshToken = tokenUtils.getRefreshToken({
        userId: data.user.id,
        role: data.user.role,
        name: data.user.name,
        email: data.user.email,
        status: data.user.status,
        isDeleted: Boolean(data.user.deletedAt),
        emailVerified: data.user.emailVerified
    })



    return {
        ...data,
        user: {
            ...data.user,
            isDeleted: Boolean(data.user.deletedAt),
        },
        accessToken,
        refreshToken
    }
}

const getMe = async (user: IRequestUser) => {

    const isUserExists = await prisma.user.findUnique({
        where: {
            id: user.userId
        },
        include: {
            patient: {
                include: {
                    user: true,
                    appointments: true,
                    reviews: true,
                    prescriptions: true,
                    medicalReports: true,
                    patientHealthData: true
                }
            },
            doctor: {
                include: {
                    user: true,
                    specialties: true,
                    appointments: true,
                    reviews: true,
                    prescriptions: true
                }
            },
            admin: {
                include: {
                    user: true,
                },
            }
        }
    })

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND, "user not found")
    }

    return isUserExists;

}


const getNewToken = async (refreshToken: string, sessionToken: string) => {

    const isSessionTokenExists = await prisma.session.findUnique({
        where: {
            token: sessionToken
        },
        include: {
            user: {
                select: { deletedAt: true, status: true },
            },
        },
    })

    if (!isSessionTokenExists) {
        throw new AppError(status.UNAUTHORIZED, "invalid session token")
    }

    if (isSessionTokenExists.user.deletedAt || isSessionTokenExists.user.status === UserStatus.DELETED) {
        throw new AppError(status.UNAUTHORIZED, "invalid session token")
    }

    const verifiedRefreshToken = jwtUtils.verifyToken(refreshToken, envVars.REFRESH_TOKEN_SECRET)

    if (!verifiedRefreshToken.success && verifiedRefreshToken.error) {
        throw new AppError(status.UNAUTHORIZED, "invalid refresh token")
    }

    const data = verifiedRefreshToken.data as JwtPayload

    const newAccessToken = tokenUtils.getAccessToken({
        userId: data.id,
        role: data.role,
        name: data.name,
        email: data.email,
        status: data.status,
        isDeleted: Boolean(data.deletedAt) || data.isDeleted === true,
        emailVerified: data.emailVerified
    })

    const newRefreshToken = tokenUtils.getRefreshToken({
        userId: data.userId,
        role: data.role,
        name: data.name,
        email: data.email,
        status: data.status,
        isDeleted: Boolean(data.deletedAt) || data.isDeleted === true,
        emailVerified: data.emailVerified
    })

    const updatedSession = await prisma.session.update({
        where: {
            token: sessionToken
        },
        data: {
            expiresAt: new Date(Date.now() + ms(envVars.BETTER_AUTH_SESSION_TOKEN_EXPIRES_IN as StringValue))
        }
    })


    return {
        newAccessToken,
        newRefreshToken,
        sessionToken: updatedSession.token
    }

}


const changePassword = async (payload: IChangePasswordPayload, sessionToken: string) => {
    const session = await auth.api.getSession({
        headers: new Headers({
            Authorization: `Bearer ${sessionToken}`
        })
    })

    if (!session) {
        throw new AppError(status.UNAUTHORIZED, "invalid session token")
    }

    if (session.user.deletedAt || session.user.status === UserStatus.DELETED) {
        throw new AppError(status.UNAUTHORIZED, "invalid session token")
    }

    const { currentPassword, newPassword } = payload

    const result = await auth.api.changePassword({
        body: {
            currentPassword,
            newPassword,
            revokeOtherSessions: true

        },
        headers: new Headers({
            Authorization: `Bearer ${sessionToken}`
        })
    })


    if(session.user.needPasswordChange) {
        await prisma.user.update({
            where:{
                id:session.user.id
            },
            data:{
                needPasswordChange:false
            }
        })
    }


    const accessToken = tokenUtils.getAccessToken({
        userId: session.user.id,
        role: session.user.role,
        name: session.user.name,
        email: session.user.email,
        status: session.user.status,
        isDeleted: Boolean(session.user.deletedAt),
        emailVerified: session.user.emailVerified
    })

    const refreshToken = tokenUtils.getRefreshToken({
        userId: session.user.id,
        role: session.user.role,
        name: session.user.name,
        email: session.user.email,
        status: session.user.status,
        isDeleted: Boolean(session.user.deletedAt),
        emailVerified: session.user.emailVerified
    })





    return {
        accessToken,
        refreshToken,
        ...result
    }
}


const logoutUser = async (sessionToken: string) => {

    const result = await auth.api.signOut({
        headers: new Headers({
            Authorization: `Bearer ${sessionToken}`
        })

    })


    return result
}

const verifyEmail = async (email:string,otp:string) => {

    const result = await auth.api.verifyEmailOTP({
        body:{
            email,otp
        }
    })

    if(result.status && !result.user.emailVerified) {
        await prisma.user.update({
            where:{
                email
            },
            data:{
                emailVerified:true
            }
        })
    }

    return result
}


const forgetPassword = async (email:string) => {

    const isUserExists= await prisma.user.findUnique({
        where:{
            email
        }
    })

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND,"user not found")
    }

    if(!isUserExists.emailVerified) {
        throw new AppError(status.BAD_REQUEST,"email not verified")
    }

    if (isUserExists.deletedAt || isUserExists.status === UserStatus.DELETED) {

        throw new AppError(status.NOT_FOUND,"user not found")
    }

    await auth.api.requestPasswordResetEmailOTP({
        body:{
            email
        }
    })



}



const resetPassword = async (email:string,otp:string,newPassword:string) => {

    const isUserExists= await prisma.user.findUnique({
        where:{
            email
        }
    })

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND,"user not found")
    }

    if(!isUserExists.emailVerified) {
        throw new AppError(status.BAD_REQUEST,"email not verified")
    }

    if (isUserExists.deletedAt || isUserExists.status === UserStatus.DELETED) {

        throw new AppError(status.NOT_FOUND,"user not found")
    }

    await auth.api.resetPasswordEmailOTP({
        body:{
            email,
            otp,
            password:newPassword
        }
    })


    if (isUserExists.needPasswordChange) {
        await prisma.user.update({
            where: {
                id: isUserExists.id
            },
            data: {
                needPasswordChange: false
            }
        })
    }

    await prisma.session.deleteMany({
        where:{
            userId:isUserExists.id
        }
    })

}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
const googleLoginSuccess = async (session:Record<string,any>) => {

    const isPatientExists = await prisma.patient.findUnique({
        where:{
            userId:session.user.id
        }
    })

    if(!isPatientExists) {
        await prisma.patient.create({
            data:{
                userId:session.user.id,
            }
        })
    }

    const accessToken = tokenUtils.getAccessToken({
        userId:session.user.id,
        role:session.user.role,
        name:session.user.name
    })

    const refreshToken = tokenUtils.getRefreshToken({
        userId:session.user.id,
        role:session.user.role,
        name:session.user.name
    })

return {
    accessToken,refreshToken
}



}


export const AuthServices = {
    registerPatient,
    loginUser,
    getMe,
    getNewToken,
    changePassword,
    logoutUser,
    verifyEmail,
    resetPassword,
    forgetPassword,
    googleLoginSuccess

}