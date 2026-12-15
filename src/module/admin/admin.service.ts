import status from "http-status";
import { prisma } from "../../lib/prisma";
import { IChangeUserRolePayload, IChangeUserStatusPayload, IUpdateAdminPayload } from "./admin.interface";
import AppError from "../../errorHelpers/appError";
import { Role, UserStatus } from "../../generated/prisma/enums";
import { IRequestUser } from "../../interfaces/requestUser.interface";

const getAllAdmins = async () => {
    const admins = await prisma.admin.findMany({
        include: {
            user: true,
        }
    })
    return admins;
}

const getAdminById = async (id: string) => {
    const admin = await prisma.admin.findUnique({
        where: {
            id,
        },
        include: {
            user: true,
        }
    })
    return admin;
}

const updateAdmin = async (id: string, payload: IUpdateAdminPayload) => {
    //TODO: Validate who is updating the admin user. Only super admin can update admin user and only super admin can update super admin user but admin user cannot update super admin user

    const isAdminExist = await prisma.admin.findUnique({
        where: {
            id,
        },
        select: { userId: true },
    })

    if (!isAdminExist) {
        throw new AppError(status.NOT_FOUND, "Admin Or Super Admin not found");
    }

    const { admin } = payload;

    const { name, profilePhoto, ...adminData } = admin ?? {};

    return prisma.$transaction(async (tx) => {
        await tx.admin.update({
            where: { id },
            data: adminData,
        });

        if (name !== undefined || profilePhoto !== undefined) {
            await tx.user.update({
                where: { id: isAdminExist.userId },
                data: {
                    ...(name !== undefined ? { name } : {}),
                    ...(profilePhoto !== undefined ? { image: profilePhoto } : {}),
                },
            });
        }

        return tx.admin.findUniqueOrThrow({
            where: { id },
            include: { user: true },
        });
    });
}

// Soft-delete the user and revoke their sessions and accounts.
const deleteAdmin = async (id: string, user: IRequestUser) => {


    //TODO: Validate who is deleting the admin user. Only super admin can delete admin user and only super admin can delete super admin user but admin user cannot delete super admin user

    


    const isAdminExist = await prisma.admin.findUnique({
        where: {
            id,
        }
    })

    if (!isAdminExist) {
        throw new AppError(status.NOT_FOUND, "Admin Or Super Admin not found");
    }

    if (isAdminExist.userId === user.userId) {
        throw new AppError(status.BAD_REQUEST, "You cannot delete yourself");
    }

    const result = await prisma.$transaction(async (tx) => {
        await tx.user.update({
            where: { id: isAdminExist.userId },
            data: {
                deletedAt: new Date(),
                status: UserStatus.DELETED // Optional: you may also want to block the user
            },
        })

        await tx.session.deleteMany({
            where: { userId: isAdminExist.userId }
        })

        await tx.account.deleteMany({
            where: { userId: isAdminExist.userId }
        })

        const admin = await tx.admin.findUniqueOrThrow({
            where: { id },
            include: { user: true },
        });

        return admin;
    }
    )

    return result;
}

const changeUserStatus = async (user: IRequestUser, payload: IChangeUserStatusPayload) => {

    const isAdminExist = await prisma.admin.findUniqueOrThrow({
        where: { userId: user.userId },
        include:{
            user:true
        }
    })

    const {userId,userStatus} = payload;

    const userToChangeStatus = await prisma.user.findUniqueOrThrow({
        where:{
            id:userId
        }
    })

const selfStatusChange = isAdminExist.userId === userId

if(selfStatusChange) {
    throw new AppError(status.BAD_REQUEST,"you can not change your own status")
}

if (isAdminExist.user.role === Role.ADMIN && userToChangeStatus.role === Role.SUPER_ADMIN) {
    throw new AppError(status.BAD_REQUEST,"you can't change the status of super admin")
}

if(isAdminExist.user.role === Role.ADMIN && userToChangeStatus.role === Role.ADMIN) {
    throw new AppError(status.BAD_REQUEST,"you can't change the status of another admin")
}

if(userStatus === UserStatus.DELETED) {

    throw new AppError(status.BAD_REQUEST,"you can't set user status to deleted. to delete a user you have to use role specific delete api")

}

const updatedUser = await prisma.user.update({
    where:{
        id:userId
    },
    data:{
        status:userStatus
    }
})

return updatedUser

}

const changeUserRole = async (user:IRequestUser,payload:IChangeUserRolePayload) => {

    const isSuperAdminExists = await prisma.admin.findFirstOrThrow({
        where:{
            userId:user.userId,
            user:{
                role:Role.SUPER_ADMIN
            }
        },
        include:{
            user:true
        }
    })

    const {userId,role}= payload

    const userToChangeRole = await prisma.user.findUniqueOrThrow({
        where:{
            id:userId
        }
    })

    const selfRoleChange = isSuperAdminExists.userId === userId

    if(selfRoleChange) {
        throw new AppError(status.BAD_REQUEST, "you can't change your own role")
    }

    if(userToChangeRole.role === Role.DOCTOR || userToChangeRole.role === Role.PATIENT) {
        throw new AppError(status.BAD_REQUEST,"you can't change the role of doctor or patient user. if you want to change the role of doctor or patient user, you have to delete the user and recreate with new role")
    }

    const updatedUser = await prisma.user.update({
        where:{
            id:userId
        },
        data:{
            role
        }
    })

    return updatedUser
}

export const AdminService = {
    getAllAdmins,
    getAdminById,
    updateAdmin,
    deleteAdmin,
    changeUserRole,
    changeUserStatus
}