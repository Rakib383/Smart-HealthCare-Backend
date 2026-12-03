import { Request, Response } from "express";
import { catchAsync } from "../../shared/catchAsync";
import { userServices } from "./user.service";
import { sendResponse } from "../../shared/sendResponse";
import status from "http-status";
import { IRequestUser } from "../../interfaces/requestUser.interface";


const createDoctor = catchAsync(async (req: Request, res: Response) => {

    const payload = req.body;

    const result = await userServices.createDoctor(payload)

    sendResponse(res, {
        httpStatusCode: status.CREATED,
        success: true,
        message: "Doctor registered successfully",
        data: result
    })



}) 

const updateMyProfile = catchAsync(async (req: Request, res: Response) => {
    const user = req.user as IRequestUser;
    const result = await userServices.updateMyProfile(user, req.body, req.file?.path);

    sendResponse(res, {
        httpStatusCode: status.OK,
        success: true,
        message: "Profile updated successfully",
        data: result,
    });
});

export const userControllers = {
    createDoctor,
    updateMyProfile,
}