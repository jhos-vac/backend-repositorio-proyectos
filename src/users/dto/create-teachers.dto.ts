import { ApiProperty } from "@nestjs/swagger";
import { Transform, Type } from 'class-transformer';
import {
    ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested,
} from "class-validator";

/** Fila de la plantilla de docentes. Sin contraseña: todos entran con la clave inicial. */
export class TeacherRowDto {
    @IsString({ message: 'falta el nombre' })
    @MaxLength(120)
    name: string;

    @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
    @IsEmail({}, { message: 'el correo no es válido' })
    email: string;

    @IsUUID('all', { message: 'la carrera no es válida' })
    careerId: string;

    /** Niveles (1 a 4) que atiende en su carrera durante el período activo. */
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(4)
    @Type(() => Number)
    @IsInt({ each: true, message: 'los niveles deben ser números del 1 al 4' })
    @Min(1, { each: true, message: 'los niveles deben ser números del 1 al 4' })
    @Max(4, { each: true, message: 'los niveles deben ser números del 1 al 4' })
    levels?: number[];

    /** Activo (por defecto) o inactivo: el inactivo no entra al sistema ni pasa al período siguiente. */
    @IsOptional()
    @IsBoolean()
    active?: boolean;
}

/** Carga masiva de docentes: se aplican todos o ninguno. Los que ya existen se actualizan. */
export class CreateTeachersDto {
    @ApiProperty({ type: [TeacherRowDto], description: 'Docentes (máximo 200 por archivo)' })
    @IsArray()
    @ArrayMinSize(1, { message: 'El archivo no tiene docentes.' })
    @ArrayMaxSize(200, { message: 'Máximo 200 docentes por archivo.' })
    @ValidateNested({ each: true })
    @Type(() => TeacherRowDto)
    teachers: TeacherRowDto[];
}
