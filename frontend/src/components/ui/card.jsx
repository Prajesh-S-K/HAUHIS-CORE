// Adapted from shadcn/ui (MIT). See THIRD_PARTY_NOTICES.md.
import React from 'react';
import { cn } from '../../lib/utils';
export function Card({className,...props}) { return <div data-slot="card" className={cn('rounded-xl border bg-card text-card-foreground shadow-sm',className)} {...props}/>; }
export function CardHeader({className,...props}) { return <div data-slot="card-header" className={cn('flex items-start justify-between gap-4 px-6 pt-6',className)} {...props}/>; }
export function CardTitle({className,...props}) { return <h2 data-slot="card-title" className={cn('font-semibold leading-tight',className)} {...props}/>; }
export function CardDescription({className,...props}) { return <p data-slot="card-description" className={cn('text-sm text-muted-foreground',className)} {...props}/>; }
export function CardContent({className,...props}) { return <div data-slot="card-content" className={cn('px-6 pb-6',className)} {...props}/>; }
