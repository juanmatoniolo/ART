// src/app/admin/facturacion/ConvenioContext.jsx
'use client';

import { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { ref, onValue } from 'firebase/database';
import { db } from '@/lib/firebase';
import { extraerValoresConvenio } from '../utils/calculos';

const ConvenioContext = createContext(null);

export const useConvenio = () => {
  const context = useContext(ConvenioContext);
  if (!context) throw new Error('useConvenio debe usarse dentro de ConvenioProvider');
  return context;
};

// La extracción de valores vive en utils/calculos.js (la usa también RP).

export const ConvenioProvider = ({ children }) => {
  const [convenios, setConvenios] = useState({});
  const [convenioSel, setConvenioSel] = useState('');
  const [convenioData, setConvenioData] = useState(null);
  const [valoresConvenio, setValoresConvenio] = useState(() => extraerValoresConvenio(null));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const conveniosRef = ref(db, 'convenios');
    const unsub = onValue(
      conveniosRef,
      (snap) => {
        if (!snap.exists()) {
          setConvenios({});
          setLoading(false);
          return;
        }
        const val = snap.val();
        setConvenios(val);
        const stored = localStorage.getItem('convenioActivoFacturacion');
        const elegir = stored && val[stored] ? stored : Object.keys(val)[0] || '';
        setConvenioSel(elegir);
        setLoading(false);
      },
      (error) => {
        console.error('Error cargando convenios:', error);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!convenioSel || !convenios[convenioSel]) {
      setConvenioData(null);
      setValoresConvenio(extraerValoresConvenio(null));
      return;
    }
    localStorage.setItem('convenioActivoFacturacion', convenioSel);
    const data = convenios[convenioSel];
    setConvenioData(data);
    setValoresConvenio(extraerValoresConvenio(data));
  }, [convenioSel, convenios]);

  const cambiarConvenio = useCallback((nuevoConvenio) => {
    setConvenioSel(nuevoConvenio);
  }, []);

  const actualizarValores = useCallback(() => {
    if (convenioData) {
      const nuevosValores = extraerValoresConvenio(convenioData);
      setValoresConvenio(nuevosValores);
      return nuevosValores;
    }
    return valoresConvenio;
  }, [convenioData, valoresConvenio]);

  const value = useMemo(() => ({
    convenios,
    convenioSel,
    convenioData,
    valoresConvenio,
    loading,
    cambiarConvenio,
    actualizarValores,

    get gastoRx() { return valoresConvenio.gastoRx; },
    get galenoRx() { return valoresConvenio.galenoRx; },
    get gastoOperatorio() { return valoresConvenio.gastoOperatorio; },
    get galenoQuir() { return valoresConvenio.galenoQuir; },
    get pension() { return valoresConvenio.pension; },
    get otrosGastos() { return valoresConvenio.otrosGastos; },
    get valorUB() { return valoresConvenio.valorUB; },
    get consulta() { return valoresConvenio.consulta; },
    get Curaciones_R() { return valoresConvenio.Curaciones_R; },

    // ✅ Getters para los nuevos módulos
    get diaPensionInternacionPiso() { return valoresConvenio.Dia_Pension_Internacion_Piso; },
    get diaUTI() { return valoresConvenio.Dia_UTI; },
    get ecoAbdominal() { return valoresConvenio.Ecografia_Abdominal_Completa; },
    get moduloOxigeno() { return valoresConvenio.Modulo_Oxigeno; },
    get gastosArtroscopiaCompleja() { return valoresConvenio.Gastos_Artroscopia_Compleja; },
  }), [
    convenios, convenioSel, convenioData, valoresConvenio, loading,
    cambiarConvenio, actualizarValores
  ]);

  return (
    <ConvenioContext.Provider value={value}>
      {children}
    </ConvenioContext.Provider>
  );
};