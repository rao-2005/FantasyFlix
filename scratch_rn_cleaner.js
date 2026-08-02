const fs = require('fs');
const path = require('path');

const directoryPath = path.join(__dirname, 'Flix_Win', 'src');

function findFiles(dir, fileList = []) {
  const files = fs.readdirSync(dir);

  for (const file of files) {
    const filePath = path.join(dir, file);
    if (fs.statSync(filePath).isDirectory()) {
      findFiles(filePath, fileList);
    } else {
      fileList.push(filePath);
    }
  }

  return fileList;
}

const allFiles = findFiles(directoryPath);

for (const file of allFiles) {
  if (file.endsWith('.ts') || file.endsWith('.tsx')) {
    let content = fs.readFileSync(file, 'utf-8');
    let changed = false;

    if (content.includes('@react-native-async-storage/async-storage')) {
      content = content.replace(/import AsyncStorage from '@react-native-async-storage\/async-storage';/g, '');
      content = content.replace(/createJSONStorage\(\(\) => AsyncStorage\)/g, 'createJSONStorage(() => localStorage)');
      content = content.replace(/AsyncStorage\.setItem\(/g, 'localStorage.setItem(');
      content = content.replace(/AsyncStorage\.getItem\(/g, 'localStorage.getItem(');
      // Wait, localStorage is synchronous. AsyncStorage returns a promise.
      // Zustand handles createJSONStorage synchronously or asynchronously. But providerStore might await AsyncStorage.
      content = content.replace(/await AsyncStorage/g, 'localStorage');
      changed = true;
    }

    if (content.includes('react-native')) {
      // Remove Platform
      content = content.replace(/import \{ Platform \} from 'react-native';/g, '');
      content = content.replace(/const isAndroid = Platform\.OS === 'android';/g, 'const isAndroid = false;');
      changed = true;
    }

    if (changed) {
      fs.writeFileSync(file, content, 'utf-8');
      console.log(`Updated: ${file}`);
    }
  }
}
