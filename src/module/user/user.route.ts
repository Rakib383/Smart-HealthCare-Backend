import { NextFunction, Request, Response, Router } from "express";
import { userControllers } from "./user.controller";

import * as z from "zod";
import { Gender } from "../../generated/prisma/enums";
import { validateRequest } from "../../shared/validateRequest";
import { createDoctorZodSchema } from "./user.validation";
import { checkAuth } from "../../middleware/checkAuth";
import { Role } from "../../generated/prisma/enums";
import { profilePhotoUpload } from "../../config/multer.config";
import { updateMyProfileZodSchema } from "./user.validation";








export const UserRoutes = Router()




UserRoutes.post("/create-doctor", validateRequest(createDoctorZodSchema), userControllers.createDoctor)

UserRoutes.patch(
    "/me/profile",
    checkAuth(Role.PATIENT, Role.DOCTOR, Role.ADMIN, Role.SUPER_ADMIN),
    profilePhotoUpload.single("profilePhoto"),
    validateRequest(updateMyProfileZodSchema),
    userControllers.updateMyProfile,
)

