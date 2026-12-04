-- Login exclusivo da Conversão RTC 2027 (só acessa /api/auth e /api/rtc-2027).
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'RTC_2027';
