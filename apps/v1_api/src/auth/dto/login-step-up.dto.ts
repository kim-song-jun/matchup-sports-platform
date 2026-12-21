import { IsString, Length, Matches } from 'class-validator';

export class LoginStepUpResendDto {
  @IsString()
  @Length(20, 128)
  challengeToken!: string;
}

export class LoginStepUpVerifyDto extends LoginStepUpResendDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: '인증 코드는 6자리 숫자예요.' })
  code!: string;
}
