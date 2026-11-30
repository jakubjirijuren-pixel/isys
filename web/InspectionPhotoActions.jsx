import React, { useRef } from "react";
import "./inspection-photo-actions.css";

export default function InspectionPhotoActions({ onChange }) {
  const camera = useRef(null);
  const gallery = useRef(null);

  return (
    <div className="inspection-photo-actions">
      <button type="button" className="primary" onClick={() => camera.current.click()}>
        Vyfotit
      </button>
      <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={onChange} />
      <button type="button" className="secondarybutton" onClick={() => gallery.current.click()}>
        Vybrat z galerie
      </button>
      <input ref={gallery} hidden type="file" accept="image/*" multiple onChange={onChange} />
    </div>
  );
}
