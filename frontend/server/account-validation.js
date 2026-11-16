import { z } from "zod";
import { cleanName } from "../../shared/security.js";

export const usernameSchema = z.string().trim().min(3).max(24).regex(/^[a-zA-Z0-9_]+$/u).transform((value) => value.toLowerCase());
export const passwordSchema = z.string().min(12).max(128);
export const nameSchema = z.string().max(100).regex(/^[^\p{Cc}\p{Cf}]+$/u).transform(cleanName).pipe(z.string().min(2).max(32));

export const registrationSchema = z.object({
  username: usernameSchema,
  name: nameSchema,
  password: passwordSchema,
  confirmPassword: passwordSchema,
}).refine(({ password, confirmPassword }) => password === confirmPassword, { path: ["confirmPassword"] });
