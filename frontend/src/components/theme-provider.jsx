// Vite theme-provider pattern adapted from shadcn/ui (MIT).
import React,{createContext,useContext,useEffect,useState} from 'react';
const Context=createContext(null);
const valid=['dark','light','system'];
export function readTheme(){
  try{const stored=localStorage.getItem('hauhis-theme');return valid.includes(stored)?stored:'dark';}catch{return 'dark';}
}
export function ThemeProvider({children}){
  const [theme,setThemeState]=useState(readTheme);
  const [systemDark,setSystemDark]=useState(()=>window.matchMedia('(prefers-color-scheme: dark)').matches);
  const resolvedTheme=theme==='system'?(systemDark?'dark':'light'):theme;
  useEffect(()=>{
    const media=window.matchMedia('(prefers-color-scheme: dark)');
    const onChange=e=>setSystemDark(e.matches);
    const sync=e=>{if(e.key==='hauhis-theme')setThemeState(valid.includes(e.newValue)?e.newValue:'dark');};
    media.addEventListener('change',onChange);window.addEventListener('storage',sync);
    return()=>{media.removeEventListener('change',onChange);window.removeEventListener('storage',sync);};
  },[]);
  useEffect(()=>{
    const root=document.documentElement;
    root.classList.remove('dark','light');root.classList.add(resolvedTheme);
    root.dataset.theme=resolvedTheme;root.style.colorScheme=resolvedTheme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',resolvedTheme==='dark'?'#111c19':'#e8ece6');
  },[resolvedTheme]);
  const setTheme=value=>{if(!valid.includes(value))return;try{localStorage.setItem('hauhis-theme',value);}catch{}setThemeState(value);};
  return <Context.Provider value={{theme,resolvedTheme,setTheme}}>{children}</Context.Provider>;
}
export function useTheme(){return useContext(Context);}
