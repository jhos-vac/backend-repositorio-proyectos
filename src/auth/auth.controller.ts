import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { CreateUserDto } from "src/users/dto/create-user.dto";
import { UserModel as User } from "src/prisma/generated/models/User";
import { AuthService } from "./auth.service";
import { AllowPendingPassword, Auth, GetUser, Public } from "./decorators";
import { ForgotPasswordDto } from "./dto/forgot-password.dto";
import { LoginDto } from "./dto/loginDto";
import { clearRefreshCookie, moveRefreshToCookie, readRefreshCookie } from "./refresh-cookie";
import { ResetPasswordDto } from "./dto/reset-password.dto";
import { ValidRoles } from "./enums/valid-roles.enum";

const MINUTE = 60_000;

@ApiTags("auth")
@Controller("auth")
export class AuthController {
    constructor(private authService: AuthService) {}

    /** Login: público, limitado a 5 intentos por minuto y por IP. */
    @Public()
    @Throttle({ default: { limit: 5, ttl: MINUTE } })
    @HttpCode(HttpStatus.OK)
    @Post("login")
    async login(@Body() loginDto: LoginDto, @Res({ passthrough: true }) res: Response) {
        // BE-02: el refresh token queda en una cookie httpOnly, no en el cuerpo
        return moveRefreshToCookie(res, await this.authService.login(loginDto));
    }

    /** Crea usuarios con cualquier rol: solo ADMIN. No hay registro público (RN-01). */
    @Auth(ValidRoles.ADMIN)
    @Post("register-admin")
    registeradmin(@Body() createUserDto: CreateUserDto) {
        return this.authService.registerAdmin(createUserDto);
    }

    /** Renueva tokens con el refresh token de la cookie (público: no hay access válido). */
    @Public()
    @Throttle({ default: { limit: 20, ttl: MINUTE } })
    @HttpCode(HttpStatus.OK)
    @Post("refresh-token")
    async refreshToken(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
        try {
            return moveRefreshToCookie(res, await this.authService.refreshToken(readRefreshCookie(req)));
        } catch (err) {
            clearRefreshCookie(res);
            throw err;
        }
    }

    /** Cierra todas las sesiones del usuario autenticado. */
    @Auth()
    @AllowPendingPassword()
    @HttpCode(HttpStatus.OK)
    @Post("logout")
    async logout(@GetUser() user: User, @Res({ passthrough: true }) res: Response) {
        clearRefreshCookie(res);
        return this.authService.logout(user.id);
    }

    @Public()
    @Throttle({ default: { limit: 3, ttl: MINUTE } })
    @HttpCode(HttpStatus.OK)
    @Post("forgot-password")
    forgotPassword(@Body() dto: ForgotPasswordDto) {
        return this.authService.forgotPassword(dto.email);
    }

    @Public()
    @Throttle({ default: { limit: 5, ttl: MINUTE } })
    @HttpCode(HttpStatus.OK)
    @Post("reset-password/:token")
    resetPassword(@Param("token") token: string, @Body() dto: ResetPasswordDto) {
        return this.authService.resetPassword(token, dto.password);
    }
}
