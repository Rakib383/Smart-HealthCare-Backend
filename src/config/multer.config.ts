import { CloudinaryStorage } from "multer-storage-cloudinary";
import { cloudinaryUpload } from "./cloudinary.config";
import multer from "multer";
import status from "http-status";
import AppError from "../errorHelpers/appError";


const storage = new CloudinaryStorage({
    cloudinary:cloudinaryUpload,
    params: async (req,file) => {

        const originalName = file.originalname

        const extension = originalName.split(".").pop()?.toLocaleLowerCase()

        const fileNameWithoutExtension = originalName.split(".").slice(0,-1)
        .join(".")
        .toLowerCase()
        .replace(/\s+/g,"-")
        .replace(/[^a-z0-9-]/g,"")

        const uniqueName = Math.random().toString(36).substring(2)+"-"+Date.now()+"-"+fileNameWithoutExtension

        const folder = extension  === "pdf" ? "pdfs" : "images"

        return {
            folder:`smart-healthcare/${folder}`,
            public_id:uniqueName,
            resource_type:"auto"

        }

    }
})

export const multerUpload = multer({storage})
export const profilePhotoUpload = multer({
    storage,
    limits: {
        files: 1,
        fileSize: 5 * 1024 * 1024,
    },
    fileFilter: (_req, file, callback) => {
        const allowedMimeTypes = ["image/jpeg", "image/png", "image/webp"];

        if (!allowedMimeTypes.includes(file.mimetype)) {
            callback(new AppError(status.BAD_REQUEST, "Profile photos must be JPG, PNG, or WebP images"));
            return;
        }

        callback(null, true);
    },
});