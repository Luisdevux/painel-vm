import type { ReactNode } from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/core/utils/cn';

interface SwitchFieldProps {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: string;
  className?: string;
}

export function SwitchField({
  label,
  description,
  title,
  className,
  ...control
}: SwitchFieldProps) {
  return (
    <label title={title} className={cn('flex cursor-pointer items-center gap-2.5 text-sm', className)}>
      <Switch {...control} />
      <span className="min-w-0">
        {label}
        {description && <span className="block text-[13px] text-muted-foreground">{description}</span>}
      </span>
    </label>
  );
}
