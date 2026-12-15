import dotenv from "dotenv";
import { UsageError } from "./refresh/args";
import { main } from "./refresh/run";

dotenv.config({ quiet: true });

main(process.argv.slice(2)).then(
  (code) => {
    process.exit(code);
  },
  (error: unknown) => {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exit(1);
    }
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
