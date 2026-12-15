import { Response } from "express";


interface IResponseData<T>{
    httpStatusCode:number;
    success:boolean;
    message:string;
    data?:T,
    meta?:{
        page:number;
        limit:number;
        total:number;
        totalPages:number;
    }
}

const normalizeRoleIdentity = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return value.map(normalizeRoleIdentity);
    }

    if (!value || typeof value !== "object" || value instanceof Date) {
        return value;
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
        return value;
    }

    const record = value as Record<string, unknown>;
    const normalized = Object.fromEntries(
        Object.entries(record).map(([key, item]) => [key, normalizeRoleIdentity(item)]),
    );
    const linkedUser = normalized.user;
    const isUserRecord =
        typeof normalized.email === "string"
        && "role" in normalized
        && "deletedAt" in normalized;

    if (isUserRecord) {
        normalized.isDeleted = Boolean(normalized.deletedAt);
    }

    if (linkedUser && typeof linkedUser === "object") {
        const user = linkedUser as Record<string, unknown>;
        return {
            ...normalized,
            name: user.name,
            email: user.email,
            profilePhoto: user.image,
            isDeleted: Boolean(user.deletedAt),
            deletedAt: user.deletedAt,
        };
    }

    return normalized;
};

export const sendResponse = <T> (res:Response,responseData:IResponseData<T>)=>{

    const {httpStatusCode,success,message,data,meta}=responseData

    res.status(httpStatusCode).json({
        success,
        message,
        data: normalizeRoleIdentity(data),
        meta
    })

}