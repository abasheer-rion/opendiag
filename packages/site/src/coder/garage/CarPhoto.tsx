import { CarCredit, CarImage } from "../../components/CarImage.tsx";

export function CarPhoto({ code, models }: { code: string; models: readonly string[] }) {
  return (
    <div className="coder-photo">
      <CarImage code={code} models={models} faceRight floor />
      <CarCredit code={code} faceRight />
    </div>
  );
}
