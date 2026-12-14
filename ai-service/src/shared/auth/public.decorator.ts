import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

// Marks a route that the global UserContextGuard lets through without an internal token.
// Use only for routes that expose no user data, such as /metrics.
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
