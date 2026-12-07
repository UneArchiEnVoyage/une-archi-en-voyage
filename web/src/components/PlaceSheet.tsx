import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { CATEGORIES, STATUSES, categoryOf, googleEmbedUrl, googleMapsUrl, type Place } from "../model";
import { CategoryIcon, Icon } from "./Icon";

export function PlaceSheet({ place, onClose }: { place: Place; onClose: () => void }) {
  const [notes, setNotes] = useState(place.notes ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setNotes(place.notes ?? ""), [place.id, place.notes]);

  const save = (fields: Partial<Place>) => supabase.from("places").update(fields).eq("id", place.id);
  const c = categoryOf(place.category);
  const where = [place.city, place.region, place.country].filter(Boolean).join(" · ");

  async function changePhoto(file: File) {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return;
    const path = `${u.user.id}/${place.id}-${Date.now()}.jpg`;
    const { error } = await supabase.storage.from("photos").upload(path, file, { upsert: true, contentType: file.type });
    if (error) return;
    const { data } = supabase.storage.from("photos").getPublicUrl(path);
    await save({ photo_url: data.publicUrl, photo_credit: "Ma photo" });
  }

  return (
    <aside className="sheet" role="dialog" aria-label={place.name}>
      <button className="icon-btn sheet-close" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button>
      <figure className="sheet-photo">
        {place.photo_url ? <img src={place.photo_url} alt="" /> : <div className="photo-empty"><CategoryIcon id={place.category} size={40} /></div>}
        {place.photo_credit && <figcaption>{place.photo_credit}</figcaption>}
        <label className="photo-change">
          Changer la photo
          <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && changePhoto(e.target.files[0])} />
        </label>
      </figure>

      <div className="sheet-body">
        <p className="eyebrow" style={{ color: c.color }}>{c.label.replace(/s$/, "")}</p>
        <h2>{place.name}</h2>
        {where && <p className="muted">{where}</p>}
        {place.address && <p className="address">{place.address}</p>}

        <figure className="gmap">
          <iframe title={`Carte Google : ${place.name}`} loading="lazy" referrerPolicy="no-referrer-when-downgrade"
            src={googleEmbedUrl(place)} />
          <a href={googleMapsUrl(place)} target="_blank" rel="noreferrer">Voir en grand dans Google Maps, avec les photos</a>
        </figure>

        <div className="segmented" role="radiogroup" aria-label="Statut">
          {STATUSES.map((s) => (
            <button key={s.id} role="radio" aria-checked={place.status === s.id}
              className={place.status === s.id ? "on" : ""} onClick={() => save({ status: s.id })}>
              {s.label}
            </button>
          ))}
        </div>

        <div className="actions">
          <a className="btn primary" href={googleMapsUrl(place)} target="_blank" rel="noreferrer">
            Ouvrir dans Google Maps
          </a>
          {place.source_url && (
            <a className="btn ghost" href={place.source_url} target="_blank" rel="noreferrer">
              Voir la vidéo
            </a>
          )}
        </div>

        <label className="field">
          <span>Catégorie</span>
          <select value={place.category} onChange={(e) => save({ category: e.target.value })}>
            {CATEGORIES.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </label>

        <label className="field">
          <span>Destination</span>
          <input defaultValue={place.destination ?? place.city ?? ""} placeholder="ex. Lisbonne, Bretagne secrète…"
            onBlur={(e) => e.target.value !== (place.destination ?? "") && save({ destination: e.target.value || null })} />
        </label>

        <label className="field">
          <span>Mes notes</span>
          <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes !== (place.notes ?? "") && save({ notes })} placeholder="Ambiance, matériaux, ce qui m'a plu…" />
        </label>

        <div className="danger">
          {confirmDelete ? (
            <>
              <span>Supprimer définitivement ce lieu ?</span>
              <button className="btn danger-btn" onClick={async () => { await supabase.from("places").delete().eq("id", place.id); onClose(); }}>Supprimer</button>
              <button className="btn ghost" onClick={() => setConfirmDelete(false)}>Annuler</button>
            </>
          ) : (
            <button className="link-btn" onClick={() => setConfirmDelete(true)}><Icon name="trash" size={16} /> Supprimer ce lieu</button>
          )}
        </div>
      </div>
    </aside>
  );
}
