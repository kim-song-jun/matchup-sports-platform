import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

/**
 * 「회비 관리 시작하기」 한 화면의 네 칸 — 월 회비·납부일, 팀 계좌, 지금 통장 잔액, 총무(선택).
 * 문자열 칸의 앞뒤 공백은 서비스가 다듬고 빈 값을 다시 거른다(공백만 넣은 은행 이름을 막는다).
 */
export class StartTeamDuesDto {
  /** 월 회비(원). 회비를 걷지 않는 팀은 시작할 이유가 없어 1원부터 받는다. 상한은 팀 정보 칸과 같다. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  monthlyAmount!: number;

  /** 매달 납부 기한 날짜. 31은 「말일」 — 그 달에 없는 날은 마지막 날로 본다. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay!: number;

  @IsString()
  @MaxLength(30)
  bankName!: string;

  /** 숫자와 하이픈만. 은행마다 자릿수가 달라 길이만 넉넉히 묶는다. */
  @IsString()
  @Matches(/^\s*[0-9][0-9-]{4,28}[0-9]\s*$/, { message: '계좌번호는 숫자와 - 만 적어 주세요.' })
  accountNumber!: string;

  @IsString()
  @MaxLength(30)
  accountHolder!: string;

  /** 시작할 때 팀 통장에 있던 돈(원). 모르면 0. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  openingBalance!: number;

  /** 총무로 맡길 활성 팀원. 생략하거나 null 이면 팀장 혼자 관리한다. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  treasurerUserId?: string | null;
}
