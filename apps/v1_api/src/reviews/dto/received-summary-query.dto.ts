import { IsIn, IsOptional, Matches } from 'class-validator';

export class ReceivedSummaryQueryDto {
  @IsIn(['user', 'team'])
  targetType!: 'user' | 'team';

  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: '기간은 YYYY-MM 형식으로 입력해 주세요.' })
  period?: string;
}
