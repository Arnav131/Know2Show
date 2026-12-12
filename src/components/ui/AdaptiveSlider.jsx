'use client';

import { useState, useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '@/lib/utils';

const DEFAULT_MIN = 50;
const DEFAULT_MAX = 350;
const DEFAULT_STEP = 25;
const DEFAULT_VALUE = 200;

const getColorSettings = (value, min, max) => {
  const percentage = (value - min) / (max - min);

  if (percentage < 0.5) {
    return {
      text: '#10B981',
      gradient: 'linear-gradient(to right, #FEB101, #FE7C09)',
      thumbBorder: '#10B981',
    };
  } else if (percentage < 0.7) {
    return {
      text: '#FE55B7',
      gradient: 'linear-gradient(to right, #FE55B74D, #FE55B7)',
      thumbBorder: '#F97316',
    };
  } else {
    return {
      text: '#D946EF',
      gradient: 'linear-gradient(to right, #DAB0FE, #4946FF)',
      thumbBorder: '#D946EF',
    };
  }
};

const getEspressoFill = (value, min, max) => {
  const percentage = max === min ? 0 : (value - min) / (max - min);
  if (percentage >= 0.75) {
    return 'linear-gradient(to right, #211A16, #A64B2A)';
  }
  return '#211A16';
};

export const AdaptiveSlider = ({
  value,
  min = DEFAULT_MIN,
  max = DEFAULT_MAX,
  step = DEFAULT_STEP,
  defaultValue = DEFAULT_VALUE,
  onChange,
  variant = 'default',
  label = 'Calories',
  unit = 'kCal',
  displayValue,
  sublabel,
  dotsCount = 6,
  className,
  children,
}) => {
  const [internalValue, setInternalValue] = useState(defaultValue);

  const currentValue = value ?? internalValue;
  const safeRange = max - min || 1;
  const percentage = Math.min(100, Math.max(0, ((currentValue - min) / safeRange) * 100));

  const colorSettings = useMemo(
    () => getColorSettings(currentValue, min, max),
    [currentValue, min, max],
  );

  const espressoFill = useMemo(
    () => getEspressoFill(currentValue, min, max),
    [currentValue, min, max],
  );

  const dots = useMemo(
    () =>
      Array.from({ length: dotsCount }).map((_, i) => (
        <div
          key={i}
          className={cn(
            'z-30 h-1.5 w-1.5 rounded-full transition-colors',
            variant === 'espresso'
              ? 'bg-[#D8D2C5]'
              : 'bg-[#C4B9FA] dark:bg-neutral-600',
          )}
          style={{ opacity: variant === 'espresso' ? 0.9 : 0.8 }}
        />
      )),
    [dotsCount, variant],
  );

  const handleSliderChange = (e) => {
    const val = Number(e.target.value);
    setInternalValue(val);
    onChange?.(val);
  };

  const renderedCounter = (displayValue ?? currentValue).toString();

  if (variant === 'espresso') {
    const thumbSizePx = 44;

    return (
      <div
        className={cn(
          'w-full rounded-xl bg-[#FAF9F5] border border-[#E2DDD3] p-4 sm:p-5 space-y-4 select-none',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <span className="block text-xs font-medium text-[#5C544C]">
              {label}
            </span>
            {sublabel && (
              <span className="block text-xs text-[#766E65] truncate">
                {sublabel}
              </span>
            )}
          </div>

          <div className="flex items-baseline gap-1.5 shrink-0">
            <AnimatedText
              value={renderedCounter}
              className="overflow-hidden text-2xl sm:text-3xl font-medium font-mono tabular-nums tracking-tight text-[#211A16]"
            />
            {unit && (
              <motion.span
                layout
                className="text-xs font-mono text-[#766E65]"
              >
                {unit}
              </motion.span>
            )}
          </div>
        </div>

        <div className="group relative flex h-11 w-full items-center overflow-hidden rounded-full bg-[#EFECE4] border border-[#E2DDD3]">
          <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-5">
            {dots}
          </div>

          <motion.div
            className="pointer-events-none absolute top-0 left-0 h-full rounded-full"
            animate={{
              width: `calc((${percentage} / 100) * (100% - ${thumbSizePx}px) + ${thumbSizePx}px)`,
              background: espressoFill,
            }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
          />

          <input
            title={label}
            aria-label={label}
            type="range"
            min={min}
            max={max}
            step={step}
            value={currentValue}
            onChange={handleSliderChange}
            className="absolute inset-0 z-50 h-11 w-full cursor-pointer opacity-0"
          />

          <motion.div
            className="pointer-events-none absolute top-0 z-40 flex size-11 items-center justify-center rounded-full border-none"
            animate={{
              left: `calc((${percentage} / 100) * (100% - ${thumbSizePx}px))`,
            }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
          >
            <div className="size-8 rounded-full bg-white border border-[#D8D2C5] shadow-[inset_0_1px_2px_rgba(33,26,22,0.06)]" />
          </motion.div>
        </div>

        {children}
      </div>
    );
  }

  return (
    <motion.div
      className={cn(
        'flex h-[60vh] w-xs flex-col items-center justify-center rounded-[36px] bg-[#FEFEFE] p-6 shadow-2xl shadow-black/5 transition-colors select-none sm:w-sm sm:p-12 dark:bg-neutral-900 dark:shadow-none',
        className,
      )}
    >
      <span className="mb-2 text-xl font-bold text-[#878787] sm:text-2xl dark:text-neutral-500">
        {label}
      </span>

      <div className="mb-8 flex items-baseline gap-2">
        <AnimatedText
          value={renderedCounter}
          className="overflow-hidden text-5xl font-extrabold tracking-tight sm:text-6xl"
        />
        {unit && (
          <motion.span
            layout
            className="text-4xl font-extrabold text-[#010101] transition-colors sm:text-5xl dark:text-neutral-100"
          >
            {unit}
          </motion.span>
        )}
      </div>

      <div className="group relative flex h-13 w-full items-center overflow-hidden rounded-full bg-[#f1f3f5] transition-colors dark:bg-neutral-800">
        <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-4 transition-colors sm:px-8">
          {dots}
        </div>

        <motion.div
          className="pointer-events-none absolute top-0 left-0 h-full rounded-full"
          animate={{
            width: `calc((${percentage} / 100) * (100% - 52px) + 52px)`,
            background: colorSettings.gradient,
          }}
          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        />

        <input
          title={label}
          aria-label={label}
          type="range"
          min={min}
          max={max}
          step={step}
          value={currentValue}
          onChange={handleSliderChange}
          className="absolute inset-0 z-50 h-13 w-full cursor-pointer opacity-0"
        />

        <motion.div
          className="pointer-events-none absolute top-0 z-40 flex size-13 items-center justify-center rounded-full border-none"
          animate={{
            left: `calc((${percentage} / 100) * (100% - 52px))`,
          }}
          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        >
          <div className="size-10 rounded-full bg-white shadow-[inset_0_2px_4px_rgba(0,0,0,0.06)]" />
        </motion.div>
      </div>
    </motion.div>
  );
};

const AnimatedText = ({ value, className }) => {
  return (
    <div
      className={cn(
        'flex text-lg tracking-tight will-change-transform',
        className,
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {value.split('').map((char, index) => {
          const displayChar = char === ' ' ? '\u00A0' : char;

          return (
            <motion.span
              key={char + index}
              initial={{ opacity: 1, y: 0, scale: 1 }}
              animate={{
                opacity: 1,
                y: 0,
                scale: 1,
                transition: {
                  type: 'spring',
                  stiffness: 200,
                  damping: 20,
                },
              }}
              exit={{ opacity: 0, y: 0, scale: 1, transition: { duration: 0 } }}
            >
              {displayChar}
            </motion.span>
          );
        })}
      </AnimatePresence>
    </div>
  );
};

export default AdaptiveSlider;
