'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { motion, AnimatePresence } from 'framer-motion';
import { useSession } from '@/context/SessionContext';
import { veConveniosArt } from '@/lib/coberturaRol';
import NomencladoresMedico from '@/components/NomencladoresMedico/NomencladoresMedico';
import styles from './page.module.css';

const NomencladorNacional = dynamic(() => import('@/components/nacional/page'));
const ConveniosArt = dynamic(() => import('@/components/convenios/page'));
const NomencladorBioq = dynamic(() => import('@/components/bioquimica/page'));
const NomencladorAoter = dynamic(() => import('@/components/aoter/page'));
const NomencladorPami = dynamic(() => import('@/components/pami/page'));

// 👇 NUEVO IMPORT DE UNIMEDICAL 👇
const Cie10Panel = dynamic(() => import('@/components/Cie10/Cie10Panel'));
const NomencladorUnimedical = dynamic(() => import('@/components/unimedical/page'));

const TABS = [
  { key: 'nacional', label: 'Nomenclador Nacional', Component: NomencladorNacional },
  { key: 'convenios', label: 'Convenios ART', Component: ConveniosArt },
  { key: 'bioq', label: 'Bioquímica', Component: NomencladorBioq },
  { key: 'aoter', label: 'AOTER', Component: NomencladorAoter },
  { key: 'pami', label: 'PAMI', Component: NomencladorPami },
  // 👇 NUEVO TAB DE UNIMEDICAL 👇
  { key: 'unimedical', label: 'Unimedical', Component: NomencladorUnimedical },
  { key: 'cie10', label: 'CIE-10', Component: Cie10Panel },
];

const variants = {
  hidden: { opacity: 0, y: 10 },
  visible: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -10 },
};

// Los valores y convenios son de ART: el rol PAMI ve los códigos y unidades, sin pesos.
export default function Nomencladores() {
  const { usuario } = useSession();
  if (!usuario) return null;
  return veConveniosArt(usuario.roles) ? <NomencladorGlobal /> : <NomencladoresMedico nbuManual inicial="pami" />;
}

function NomencladorGlobal() {
  const [activeTab, setActiveTab] = useState('nacional');
  const { Component: Panel } = TABS.find((t) => t.key === activeTab);

  return (
    <main className={styles.wrapper}>
      <section className={styles.card} aria-label="Nomencladores">
        <div className={styles.cardHeader}>
          <h1 className={styles.title}>Nomencladores</h1>
        </div>

        <div className={styles.tabsWrap}>
          <ul className={styles.tabs} role="tablist" aria-label="Secciones de nomencladores">
            {TABS.map((tab) => {
              const selected = activeTab === tab.key;
              return (
                <li key={tab.key} className={styles.tabItem}>
                  <button
                    type="button"
                    role="tab"
                    id={`tab-${tab.key}`}
                    aria-selected={selected}
                    aria-controls="panel-nomencladores"
                    className={`${styles.tabButton} ${selected ? styles.activeTab : ''}`}
                    onClick={() => setActiveTab(tab.key)}
                  >
                    {tab.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div
          className={styles.tabContent}
          role="tabpanel"
          id="panel-nomencladores"
          aria-labelledby={`tab-${activeTab}`}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              variants={variants}
              initial="hidden"
              animate="visible"
              exit="exit"
              transition={{ duration: 0.22, ease: 'easeOut' }}
            >
              <Panel />
            </motion.div>
          </AnimatePresence>
        </div>
      </section>
    </main>
  );
}