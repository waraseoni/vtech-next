import PageLoader from "@/components/PageLoader";
import { CalendarCheck } from "lucide-react";

export default function AttendanceLoading() {
  return <PageLoader icon={CalendarCheck} label="Loading attendance..." tone="blue" />;
}
