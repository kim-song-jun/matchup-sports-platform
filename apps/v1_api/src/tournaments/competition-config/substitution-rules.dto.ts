import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import { SUBSTITUTION_RULE_SCOPES, type SubstitutionRuleScope } from './substitution-rules';

export class SubstitutionRuleDto {
  @IsInt()
  @Min(0)
  @Max(50)
  maxSubstitutions!: number;

  /** null 또는 생략이면 교체 기회 제한이 없다. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxSubstitutionWindows?: number | null;

  @IsBoolean()
  halftimeSubstitutionFree!: boolean;
}

export class UpdateSubstitutionRulesDto {
  @IsDateString()
  expectedVersion!: string;

  @IsIn(SUBSTITUTION_RULE_SCOPES)
  scope!: SubstitutionRuleScope;

  /** 생략하면 그 단계의 따로 정한 규칙을 지우고 공통 규칙을 따른다. */
  @IsOptional()
  @ValidateNested()
  @Type(() => SubstitutionRuleDto)
  rule?: SubstitutionRuleDto;
}
