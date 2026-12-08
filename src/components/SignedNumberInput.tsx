import { ChangeEvent, FocusEvent, useEffect, useState } from 'react';

interface SignedNumberInputProps {
  value: number;
  onChange: (nextValue: number) => void;
  ariaLabel: string;
  className?: string;
}

/**
 * Parses a sanitized signed integer string (e.g. "-402", "250", "-", "")
 * into a finite integer, preserving sign and defaulting incomplete input to 0.
 */
function parseSignedInteger(raw: string): number {
  if (!raw || raw === '-') return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
}

/**
 * Controlled text-based integer input that smoothly allows typing a leading minus
 * sign (e.g. "-" followed by "402") without stripping "-" or forcing "0" mid-entry.
 */
export function SignedNumberInput({
  value,
  onChange,
  ariaLabel,
  className = '',
}: SignedNumberInputProps) {
  const safeProp = Number.isFinite(value) ? Math.round(value) : 0;
  const [textValue, setTextValue] = useState<string>(() => String(safeProp));
  const [isFocused, setIsFocused] = useState<boolean>(false);

  // Sync external prop changes when not actively typing an intermediate state ("-" or "")
  useEffect(() => {
    if (!isFocused) {
      setTextValue(String(safeProp));
    } else if (
      textValue !== '-' &&
      textValue !== '' &&
      parseSignedInteger(textValue) !== safeProp
    ) {
      setTextValue(String(safeProp));
    }
  }, [safeProp, isFocused, textValue]);

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    let cleaned: string;

    // Allow typing "-" immediately after an initial "0"
    if (raw === '0-' || raw === '-0') {
      cleaned = '-';
    } else {
      cleaned = raw.trim().replace(/(?!^-)[^0-9]/g, '');
      // Remove redundant leading zeros like "0400" -> "400" or "-0400" -> "-400"
      cleaned = cleaned.replace(/^(-?)0+(\d)/, '$1$2');
    }

    setTextValue(cleaned);
    onChange(parseSignedInteger(cleaned));
  };

  const handleFocus = (e: FocusEvent<HTMLInputElement>) => {
    setIsFocused(true);
    e.currentTarget.select();
  };

  const handleBlur = () => {
    setIsFocused(false);
    const finalNum = parseSignedInteger(textValue);
    setTextValue(String(finalNum));
    if (finalNum !== safeProp) {
      onChange(finalNum);
    }
  };

  return (
    <input
      type="text"
      inputMode="text"
      value={textValue}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onWheel={(e) => e.currentTarget.blur()}
      aria-label={ariaLabel}
      className={className}
    />
  );
}
