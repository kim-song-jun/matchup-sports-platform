import { IsBoolean } from 'class-validator';

export class SetScheduleHiddenDto {
  @IsBoolean()
  hidden!: boolean;
}
