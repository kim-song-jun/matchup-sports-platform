import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface ApiResponse<T> {
  status: 'success';
  data: T;
  timestamp: string;
}

@Injectable()
export class TransformInterceptor<T>
  implements NestInterceptor<T, ApiResponse<T> | undefined>
{
  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<ApiResponse<T> | undefined> {
    return next.handle().pipe(
      map((data) => {
        const res = context.switchToHttp().getResponse<{ statusCode?: number } | undefined>();
        if (res?.statusCode === 304) {
          return undefined;
        }
        return {
          status: 'success' as const,
          data,
          timestamp: new Date().toISOString(),
        };
      }),
    );
  }
}
