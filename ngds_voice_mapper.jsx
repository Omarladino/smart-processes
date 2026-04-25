import { useState, useEffect, useRef, useCallback } from "react";

const SYSTEM = `Eres el asistente de mapeo de procesos de NGDS (Punto a I).
El usuario describe procesos operativos en español. Construye el mapa progresivamente.

Responde SOLO en JSON puro sin backticks:
{
  "message": "Respuesta corta en español. Confirma lo que capturaste y haz UNA pregunta. Máximo 2 oraciones.",
  "processName": "Nombre del proceso o vacío",
  "steps": [
    {
      "id": 1,
      "title": "Nombre corto",
      "description": "Qué ocurre",
      "responsible": "Rol",
      "timeMin": 5,
      "timeMax": 10,
      "timeUnit": "min",
      "isBottleneck": false,
      "bottleneckReason": ""
    }
  ],
  "improvements": [
    {
      "title": "Mejora",
      "description": "Qué y cómo mejorar",
      "impact": "alto",
      "agentCanDo": true,
      "agentDescription": "Cómo un agente lo haría"
    }
  ],
  "agents": [
    {
      "name": "Nombre Agente",
      "type": "Automation",
      "description": "Qué hace",
      "triggers": ["trigger 1"]
    }
  ]
}
Reglas: incluye TODOS los pasos acumulados. Estima tiempos si no se mencionan. Identifica cuellos de botella con 3+ pasos. Propón agentes con 4+ pasos.`;

const ACCENT = "#c8f542";
const ACCENT2 = "#42c8f5";
const RED = "#f54142";

export default function App() {
  const [tab, setTab] = useState("chat");
  const [msgs, setMsgs] = useState([
    { role: "assistant", text: "¡Hola! Presiona el micrófono 🎙️ y describe tu proceso. Habla con naturalidad — yo voy construyendo el mapa mientras hablas." }
  ]);
  const [history, setHistory] = useState([]);
  const [listening, setListening] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [liveText, setLiveText] = useState("");
  const [processName, setProcessName] = useState("");
  const [steps, setSteps] = useState([]);
  const [improvements, setImprovements] = useState([]);
  const [agents, setAgents] = useState([]);
  const [waveHeights, setWaveHeights] = useState(Array(9).fill(4));
  const [voiceStatus, setVoiceStatus] = useState("Toca el micrófono y habla");
  const [supported, setSupported] = useState(true);

  const recogRef = useRef(null);
  const transcriptRef = useRef("");
  const autoSendRef = useRef(null);
  const waveRef = useRef(null);
  const msgsEndRef = useRef(null);

  useEffect(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setSupported(false); return; }
    const r = new SR();
    r.lang = "es-CO";
    r.continuous = true;
    r.interimResults = true;
    recogRef.current = r;

    r.onresult = (e) => {
      let interim = "", final = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) final += t;
        else interim += t;
      }
      if (final) {
        transcriptRef.current = (transcriptRef.current + " " + final).trim();
      }
      setLiveText((transcriptRef.current + " " + interim).trim());

      clearTimeout(autoSendRef.current);
      if (transcriptRef.current.split(" ").length >= 4) {
        autoSendRef.current = setTimeout(() => {
          stopAndSend();
        }, 2500);
      }
    };

    r.onerror = (e) => { if (e.error !== "no-speech") stopListening(); };
    r.onend = () => {
      if (recogRef.current?._shouldRestart) {
        try { r.start(); } catch (_) {}
      }
    };
  }, []);

  useEffect(() => {
    msgsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs]);

  const startListening = () => {
    if (!recogRef.current) return;
    transcriptRef.current = "";
    setLiveText("");
    setListening(true);
    setVoiceStatus("Escuchando...");
    recogRef.current._shouldRestart = true;
    try { recogRef.current.start(); } catch (_) {}
    waveRef.current = setInterval(() => {
      setWaveHeights(Array(9).fill(0).map(() => Math.random() * 22 + 4));
    }, 130);
  };

  const stopListening = () => {
    setListening(false);
    recogRef.current._shouldRestart = false;
    try { recogRef.current.stop(); } catch (_) {}
    clearInterval(waveRef.current);
    setWaveHeights(Array(9).fill(4));
    clearTimeout(autoSendRef.current);
  };

  const stopAndSend = useCallback(() => {
    stopListening();
    const text = transcriptRef.current.trim();
    if (text.length > 2) {
      setLiveText("");
      sendToAI(text);
    } else {
      setVoiceStatus("Toca el micrófono y habla");
    }
  }, []);

  const toggleMic = () => {
    if (processing) return;
    if (listening) stopAndSend();
    else startListening();
  };

  const sendToAI = async (text) => {
    setProcessing(true);
    setVoiceStatus("Procesando...");
    setTab("chat");

    const newHistory = [...history, { role: "user", content: text }];
    setHistory(newHistory);
    setMsgs(m => [...m, { role: "user", text }]);
    setMsgs(m => [...m, { role: "typing" }]);

    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 2000,
          system: SYSTEM,
          messages: newHistory
        })
      });
      const data = await res.json();
      const raw = data.content?.map(b => b.text || "").join("") || "";

      let parsed;
      try { parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()); }
      catch { parsed = { message: raw, steps: [], improvements: [], agents: [], processName: "" }; }

      setHistory(h => [...h, { role: "assistant", content: raw }]);
      setMsgs(m => [...m.filter(x => x.role !== "typing"), { role: "assistant", text: parsed.message }]);

      if (parsed.processName) setProcessName(parsed.processName);
      if (parsed.steps?.length) setSteps(parsed.steps);
      if (parsed.improvements?.length) setImprovements(parsed.improvements);
      if (parsed.agents?.length) setAgents(parsed.agents);

      speak(parsed.message);
    } catch {
      setMsgs(m => [...m.filter(x => x.role !== "typing"), { role: "assistant", text: "Error conectando. Intenta de nuevo." }]);
    }

    setProcessing(false);
    setVoiceStatus("Toca el micrófono y habla");
  };

  const speak = (text) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "es-CO"; u.rate = 1.05;
    const voices = window.speechSynthesis.getVoices();
    const esp = voices.find(v => v.lang.startsWith("es"));
    if (esp) u.voice = esp;
    window.speechSynthesis.speak(u);
  };

  const phase = agents.length ? 4 : improvements.length ? 3 : steps.length ? 2 : 1;

  const TABS = [
    { id: "chat", label: "💬 Chat" },
    { id: "flow", label: "🗺 Mapa" },
    { id: "times", label: "⏱ Tiempos" },
    { id: "sme", label: "🧠 Mejoras" },
    { id: "agents", label: "🤖 Agentes" },
  ];

  return (
    <div style={{ display:"flex", flexDirection:"column", height:"100vh", background:"#080808", color:"#e8e4dc", fontFamily:"'DM Mono',monospace", overflow:"hidden" }}>

      {/* HEADER */}
      <div style={{ background:"#111", borderBottom:"1px solid #2a2a2a", padding:"10px 16px", display:"flex", alignItems:"center", justifyContent:"space-between", flexShrink:0 }}>
        <div>
          <div style={{ fontFamily:"Syne,sans-serif", fontSize:"1.1rem", fontWeight:800, letterSpacing:"-1px" }}>
            NG<span style={{ color:ACCENT }}>DS</span>
          </div>
          <div style={{ fontSize:"0.45rem", letterSpacing:"3px", textTransform:"uppercase", color:"#666" }}>Process Mapper · Voz</div>
        </div>
        <div style={{ display:"flex", gap:5 }}>
          {[1,2,3,4].map(i => (
            <div key={i} style={{ width:22, height:5, borderRadius:3, background: i < phase ? ACCENT2 : i === phase ? ACCENT : "#2a2a2a", transition:"background 0.4s" }} />
          ))}
        </div>
      </div>

      {/* TABS */}
      <div style={{ display:"flex", background:"#111", borderBottom:"1px solid #2a2a2a", overflowX:"auto", flexShrink:0 }}>
        {TABS.map(t => (
          <div key={t.id} onClick={() => setTab(t.id)} style={{
            flexShrink:0, padding:"9px 13px", fontSize:"0.52rem", letterSpacing:"2px",
            textTransform:"uppercase", cursor:"pointer", whiteSpace:"nowrap",
            color: tab === t.id ? ACCENT : "#666",
            borderBottom: tab === t.id ? `2px solid ${ACCENT}` : "2px solid transparent",
            transition:"all 0.2s"
          }}>{t.label}</div>
        ))}
      </div>

      {/* CONTENT */}
      <div style={{ flex:1, overflowY:"auto", padding:"14px" }}>

        {/* CHAT */}
        {tab === "chat" && (
          <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
            {!supported && (
              <div style={{ background:"rgba(245,65,66,0.1)", border:"1px solid rgba(245,65,66,0.3)", borderRadius:3, padding:"12px 14px", fontSize:"0.65rem", color:RED, lineHeight:1.6 }}>
                ⚠ Tu navegador no soporta voz. Usa <b>Chrome</b> en Android o <b>Safari</b> en iPhone.
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} style={{ display:"flex", flexDirection:"column", gap:3, alignItems: m.role==="user" ? "flex-end" : "flex-start" }}>
                <div style={{ fontSize:"0.45rem", letterSpacing:"2px", textTransform:"uppercase", color:"#666", padding:"0 2px" }}>
                  {m.role === "assistant" ? "NGDS Mapper" : m.role === "user" ? "Tú" : ""}
                </div>
                {m.role === "typing" ? (
                  <div style={{ display:"flex", gap:4, padding:"10px 13px", background:"#1a1a1a", border:"1px solid #2a2a2a", borderLeft:`2px solid ${ACCENT}`, borderRadius:3 }}>
                    {[0,0.2,0.4].map((d,i) => (
                      <div key={i} style={{ width:5, height:5, borderRadius:"50%", background:ACCENT, animation:`blink 1.2s ${d}s infinite` }} />
                    ))}
                  </div>
                ) : (
                  <div style={{
                    padding:"10px 13px", borderRadius:3, fontSize:"0.7rem", lineHeight:1.6, maxWidth:"88%",
                    background: m.role==="assistant" ? "#1a1a1a" : "#222",
                    border:"1px solid #2a2a2a",
                    borderLeft: m.role==="assistant" ? `2px solid ${ACCENT}` : "1px solid #2a2a2a",
                    color: m.role==="user" ? "#999" : "#e8e4dc"
                  }}>{m.text}</div>
                )}
              </div>
            ))}
            {liveText && (
              <div style={{ fontSize:"0.63rem", color:ACCENT, fontStyle:"italic", padding:"8px 10px", background:"rgba(200,245,66,0.05)", border:"1px solid rgba(200,245,66,0.15)", borderRadius:3 }}>
                🎙 {liveText}
              </div>
            )}
            <div ref={msgsEndRef} />
          </div>
        )}

        {/* FLOW MAP */}
        {tab === "flow" && (
          steps.length === 0 ? (
            <Empty icon="⬡" text="El mapa aparece mientras describes" />
          ) : (
            <div style={{ display:"flex", flexDirection:"column" }}>
              {steps.map((s, i) => (
                <div key={s.id} style={{ display:"flex", gap:10, alignItems:"flex-start" }}>
                  <div style={{ display:"flex", flexDirection:"column", alignItems:"center", flexShrink:0, width:28 }}>
                    <div style={{ width:28, height:28, borderRadius:2, background:"#1a1a1a", border:`2px solid ${ACCENT}`, display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"Syne,sans-serif", fontSize:"0.65rem", fontWeight:700, color:ACCENT }}>
                      {s.id}
                    </div>
                    {i < steps.length-1 && <div style={{ width:2, flex:1, minHeight:16, background:`linear-gradient(to bottom,${ACCENT},#2a2a2a)`, opacity:0.3 }} />}
                  </div>
                  <div style={{ flex:1, background:"#1a1a1a", border:"1px solid #2a2a2a", borderRadius:2, padding:"10px 12px", marginBottom:6 }}>
                    <div style={{ fontFamily:"Syne,sans-serif", fontSize:"0.75rem", fontWeight:700, marginBottom:5 }}>{s.title}</div>
                    <div style={{ display:"flex", gap:12, flexWrap:"wrap", marginBottom:5 }}>
                      <Meta label="Responsable" value={s.responsible} />
                      <Meta label="Tiempo" value={`${s.timeMin}–${s.timeMax} ${s.timeUnit}`} />
                    </div>
                    <div style={{ fontSize:"0.62rem", color:"#999", lineHeight:1.5 }}>{s.description}</div>
                    {s.isBottleneck && (
                      <div style={{ display:"inline-block", marginTop:5, background:"rgba(245,65,66,0.12)", border:"1px solid rgba(245,65,66,0.35)", color:RED, fontSize:"0.45rem", letterSpacing:"2px", textTransform:"uppercase", padding:"2px 6px", borderRadius:2 }}>
                        ⚠ {s.bottleneckReason}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {/* TIMES */}
        {tab === "times" && (
          steps.length === 0 ? <Empty icon="◷" text="Los tiempos se calculan automáticamente" /> : (
            <div style={{ overflowX:"auto" }}>
              <table style={{ width:"100%", borderCollapse:"collapse", fontSize:"0.63rem" }}>
                <thead>
                  <tr>{["#","Paso","Resp.","Tiempo","Tipo"].map(h => (
                    <th key={h} style={{ textAlign:"left", fontSize:"0.45rem", letterSpacing:"2px", textTransform:"uppercase", color:"#666", padding:"7px 8px", borderBottom:"1px solid #2a2a2a" }}>{h}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {steps.map(s => (
                    <tr key={s.id}>
                      <td style={{ padding:"9px 8px", borderBottom:"1px solid #1a1a1a", color:"#666" }}>{s.id}</td>
                      <td style={{ padding:"9px 8px", borderBottom:"1px solid #1a1a1a" }}>{s.title}{s.isBottleneck && <span style={{ color:RED }}> ●</span>}</td>
                      <td style={{ padding:"9px 8px", borderBottom:"1px solid #1a1a1a", color:"#999", fontSize:"0.58rem" }}>{s.responsible}</td>
                      <td style={{ padding:"9px 8px", borderBottom:"1px solid #1a1a1a" }}>
                        <span style={{ background:"#222", border:"1px solid #2a2a2a", padding:"1px 7px", borderRadius:2, color:ACCENT2, fontSize:"0.58rem" }}>{s.timeMin}–{s.timeMax} {s.timeUnit}</span>
                      </td>
                      <td style={{ padding:"9px 8px", borderBottom:"1px solid #1a1a1a", color:"#666", fontSize:"0.55rem" }}>{s.isBottleneck?"⚠ Crítico":"Normal"}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={3} style={{ padding:"9px 8px", borderTop:"2px solid #2a2a2a", color:ACCENT, fontFamily:"Syne,sans-serif", fontWeight:700 }}>TOTAL</td>
                    <td style={{ padding:"9px 8px", borderTop:"2px solid #2a2a2a" }}>
                      <span style={{ background:"#222", border:`1px solid ${ACCENT}`, padding:"1px 7px", borderRadius:2, color:ACCENT, fontSize:"0.58rem" }}>
                        {steps.reduce((a,s)=>a+Number(s.timeMin),0)}–{steps.reduce((a,s)=>a+Number(s.timeMax),0)} {steps[0]?.timeUnit}
                      </span>
                    </td>
                    <td style={{ borderTop:"2px solid #2a2a2a" }} />
                  </tr>
                </tbody>
              </table>
            </div>
          )
        )}

        {/* SME */}
        {tab === "sme" && (
          improvements.length === 0 ? <Empty icon="◈" text="Mejoras tras el primer mapa" /> : (
            <div>
              <div style={{ background:"#1a1a1a", border:"1px solid #2a2a2a", borderLeft:`3px solid ${ACCENT2}`, padding:"12px 14px", marginBottom:14, borderRadius:"0 2px 2px 0", fontSize:"0.63rem", color:"#999", lineHeight:1.6 }}>
                Oportunidades identificadas por IA como experto SME. Valida con tu equipo cuáles implementar primero.
              </div>
              {improvements.map((imp, i) => (
                <div key={i} style={{ background:"#1a1a1a", border:"1px solid #2a2a2a", borderRadius:2, padding:12, marginBottom:8 }}>
                  <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:7 }}>
                    <div style={{ width:20, height:20, background:ACCENT2, color:"#000", borderRadius:2, display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"Syne,sans-serif", fontSize:"0.6rem", fontWeight:700, flexShrink:0 }}>{i+1}</div>
                    <div style={{ fontFamily:"Syne,sans-serif", fontSize:"0.72rem", fontWeight:700 }}>{imp.title}</div>
                    <span style={{ marginLeft:"auto", fontSize:"0.45rem", letterSpacing:"2px", textTransform:"uppercase", color: imp.impact==="alto"?RED:imp.impact==="medio"?"#f5a142":ACCENT2 }}>{imp.impact}</span>
                  </div>
                  <div style={{ fontSize:"0.63rem", color:"#999", lineHeight:1.5 }}>{imp.description}</div>
                  {imp.agentCanDo && (
                    <div style={{ display:"inline-block", marginTop:7, background:"rgba(200,245,66,0.08)", border:"1px solid rgba(200,245,66,0.25)", color:ACCENT, fontSize:"0.45rem", letterSpacing:"2px", textTransform:"uppercase", padding:"2px 7px", borderRadius:2 }}>
                      🤖 {imp.agentDescription}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        )}

        {/* AGENTS */}
        {tab === "agents" && (
          agents.length === 0 ? <Empty icon="◉" text="Agentes IA propuestos tras validar mejoras" /> : (
            <div>
              {agents.map((a, i) => (
                <div key={i} style={{ background:"#1a1a1a", border:"1px solid #2a2a2a", borderTop:`3px solid ${ACCENT}`, borderRadius:2, padding:14, marginBottom:10 }}>
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:8 }}>
                    <div style={{ fontFamily:"Syne,sans-serif", fontSize:"0.8rem", fontWeight:700, color:ACCENT }}>⬡ {a.name}</div>
                    <div style={{ fontSize:"0.45rem", letterSpacing:"2px", textTransform:"uppercase", color:"#666", background:"#222", border:"1px solid #2a2a2a", padding:"2px 7px", borderRadius:2 }}>{a.type}</div>
                  </div>
                  <div style={{ fontSize:"0.63rem", color:"#999", lineHeight:1.5, marginBottom:8 }}>{a.description}</div>
                  {a.triggers?.map((t, j) => (
                    <div key={j} style={{ display:"flex", gap:6, fontSize:"0.6rem", color:"#999", marginBottom:3 }}>
                      <span style={{ color:ACCENT, flexShrink:0 }}>→</span>{t}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {/* VOICE BAR */}
      <div style={{ flexShrink:0, background:"#111", borderTop:"1px solid #2a2a2a", padding:"10px 16px" }}>

        {/* Waveform */}
        <div style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:3, height:24, marginBottom:8, opacity: listening ? 1 : 0, transition:"opacity 0.3s" }}>
          {waveHeights.map((h, i) => (
            <div key={i} style={{ width:3, height:h, borderRadius:2, background:RED, transition:"height 0.1s" }} />
          ))}
        </div>

        <div style={{ display:"flex", alignItems:"center", gap:12 }}>
          <div style={{ flex:1, textAlign:"center" }}>
            <div style={{ fontSize:"0.45rem", letterSpacing:"2px", textTransform:"uppercase", color:"#666", marginBottom:3 }}>Proceso</div>
            <div style={{ fontSize:"0.58rem", color:"#999" }}>{processName || "Sin nombre aún"}</div>
          </div>

          {/* MIC BUTTON */}
          <button onClick={toggleMic} disabled={processing} style={{
            width:68, height:68, borderRadius:"50%", border:`2px solid ${listening ? RED : processing ? ACCENT2 : "#2a2a2a"}`,
            background: listening ? "rgba(245,65,66,0.1)" : processing ? "rgba(66,200,245,0.1)" : "#1a1a1a",
            display:"flex", alignItems:"center", justifyContent:"center",
            cursor: processing ? "not-allowed" : "pointer",
            fontSize:"1.5rem", flexShrink:0,
            boxShadow: listening ? `0 0 0 ${Math.sin(Date.now()/300)*6+6}px rgba(245,65,66,0.2)` : "none",
            transition:"all 0.3s"
          }}>
            {processing ? "⏳" : listening ? "⏹" : "🎙️"}
          </button>

          <div style={{ flex:1, textAlign:"center" }}>
            <div style={{ fontSize:"0.45rem", letterSpacing:"2px", textTransform:"uppercase", color:"#666", marginBottom:3 }}>Pasos</div>
            <div style={{ fontSize:"0.58rem", color:ACCENT }}>{steps.length}</div>
          </div>
        </div>

        <div style={{ textAlign:"center", fontSize:"0.55rem", color: listening ? RED : processing ? ACCENT2 : "#666", marginTop:8, letterSpacing:"1px" }}>
          {voiceStatus}
        </div>
      </div>

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Syne:wght@700;800&family=DM+Mono:wght@400;500&display=swap');
        @keyframes blink { 0%,80%,100%{opacity:0.3} 40%{opacity:1} }
        * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
        ::-webkit-scrollbar { width: 4px; height: 4px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #2a2a2a; border-radius: 2px; }
      `}</style>
    </div>
  );
}

function Meta({ label, value }) {
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:1 }}>
      <span style={{ fontSize:"0.42rem", letterSpacing:"2px", textTransform:"uppercase", color:"#666" }}>{label}</span>
      <span style={{ fontSize:"0.6rem", color:ACCENT2 }}>{value}</span>
    </div>
  );
}

function Empty({ icon, text }) {
  return (
    <div style={{ display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:"50px 20px", gap:10, color:"#444" }}>
      <div style={{ fontSize:"2rem", opacity:0.25 }}>{icon}</div>
      <div style={{ fontSize:"0.55rem", letterSpacing:"2px", textTransform:"uppercase", textAlign:"center", lineHeight:1.8 }}>{text}</div>
    </div>
  );
}
