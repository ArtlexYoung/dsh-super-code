import { z } from 'zod'

export const MAX_FILE_BYTES: number = 2 * 1024 * 1024
export const pathSchema: z.ZodString = z.string().max(4096).refine(value => !value.includes('\\') && !value.includes('\0') && !value.startsWith('/') && !/^[a-z]:/i.test(value) && !value.split('/').some(part => part === '..' || part === '.'), 'WORKBENCH_PATH')
