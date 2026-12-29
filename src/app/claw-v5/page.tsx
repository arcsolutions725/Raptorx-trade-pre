import { Suspense } from "react";
import NewsroomApp from "./_components/newsroom/NewsroomApp";

export default function ClawV5Page() {
  return (
    <Suspense fallback={null}>
      <NewsroomApp />
    </Suspense>
  );
}
