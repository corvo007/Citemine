declare module "pino-roll" {
  import type { DestinationStream } from "pino";

  interface PinoRollOptions {
    file: string;
    frequency?: "daily" | "hourly" | "weekly" | number;
    dateFormat?: string;
    extension?: string;
    symlink?: boolean;
    mkdir?: boolean;
    size?: string | number;
    limit?: { count?: number; removeOtherLogFiles?: boolean };
  }

  export default function pinoRoll(options: PinoRollOptions): Promise<DestinationStream>;
}
