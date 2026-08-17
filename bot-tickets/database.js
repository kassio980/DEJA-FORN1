/**
 * Banco de Dados JSON Simples
 * Substitui o better-sqlite3 para compatibilidade com Node 26+
 * Funciona em qualquer ambiente sem compilação
 */

const fs = require('fs');
const path = require('path');

class JsonDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.data = {};
    
    // Cria diretório se não existir
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    // Carrega dados se arquivo existir
    if (fs.existsSync(dbPath)) {
      try {
        this.data = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      } catch (e) {
        this.data = {};
      }
    }
    
    this.save();
  }
  
  save() {
    fs.writeFileSync(this.dbPath, JSON.stringify(this.data, null, 2));
  }
  
  // Inicializa uma tabela
  table(name, defaultData = []) {
    if (!this.data[name]) {
      this.data[name] = defaultData;
      this.save();
    }
    return this;
  }
  
  // Prepara uma operação (simula o better-sqlite3)
  prepare(query) {
    return new JsonStatement(this, query);
  }
  
  // Executa SQL básico (apenas para CREATE TABLE)
  exec(sql) {
    const statements = sql.split(';').filter(s => s.trim());
    
    for (const stmt of statements) {
      const trimmed = stmt.trim();
      if (trimmed.toUpperCase().startsWith('CREATE TABLE IF NOT EXISTS')) {
        const match = trimmed.match(/CREATE TABLE IF NOT EXISTS (\w+)/i);
        if (match) {
          const tableName = match[1];
          if (!this.data[tableName]) {
            this.data[tableName] = [];
          }
        }
      }
    }
    
    this.save();
  }
}

class JsonStatement {
  constructor(db, query) {
    this.db = db;
    this.query = query.trim();
    this.autoIncrement = {};
  }
  
  // Extrai nome da tabela
  getTableName(type) {
    const patterns = {
      insert: /INSERT INTO (\w+)/i,
      select: /SELECT .+ FROM (\w+)/i,
      update: /UPDATE (\w+)/i,
      delete: /DELETE FROM (\w+)/i,
      replace: /INSERT OR REPLACE INTO (\w+)/i
    };
    
    const match = this.query.match(patterns[type]);
    return match ? match[1] : null;
  }
  
  // Substitui ? por valores
  interpolate(values) {
    let q = this.query;
    let idx = 0;
    return q.replace(/\?/g, () => {
      const val = values[idx++];
      if (typeof val === 'string') return `'${val.replace(/'/g, "''")}'`;
      if (val === null || val === undefined) return 'NULL';
      return val;
    });
  }
  
  // Executa INSERT, UPDATE, DELETE
  run(...values) {
    const query = this.interpolate(values);
    
    // INSERT OR REPLACE INTO config (chave, valor) VALUES (?, ?)
    if (query.toUpperCase().startsWith('INSERT OR REPLACE')) {
      const tableName = this.getTableName('replace');
      const colMatch = query.match(/\(([^)]+)\)\s*VALUES/i);
      const valMatch = query.match(/VALUES\s*\(([^)]+)\)/i);
      
      if (colMatch && valMatch) {
        const columns = colMatch[1].split(',').map(c => c.trim());
        const vals = this.parseValues(valMatch[1]);
        
        // Verifica se é a tabela config (chave única)
        if (tableName === 'config') {
          const chaveIdx = columns.indexOf('chave');
          const existingIdx = this.db.data[tableName].findIndex(r => r.chave === vals[chaveIdx]);
          
          if (existingIdx >= 0) {
            // Atualiza
            columns.forEach((col, i) => {
              this.db.data[tableName][existingIdx][col] = vals[i];
            });
          } else {
            // Insere
            const row = {};
            columns.forEach((col, i) => {
              row[col] = vals[i];
            });
            this.db.data[tableName].push(row);
          }
        } else {
          // INSERT OR REPLACE genérico - tenta encontrar por chave primária
          const row = {};
          columns.forEach((col, i) => {
            row[col] = vals[i];
          });
          this.db.data[tableName].push(row);
        }
      }
      
      this.db.save();
      return { lastInsertRowid: this.db.data[tableName]?.length || 0, changes: 1 };
    }
    
    // INSERT INTO tabela (col1, col2) VALUES (?, ?)
    if (query.toUpperCase().startsWith('INSERT INTO')) {
      const tableName = this.getTableName('insert');
      const colMatch = query.match(/\(([^)]+)\)\s*VALUES/i);
      const valMatch = query.match(/VALUES\s*\(([^)]+)\)/i);
      
      if (colMatch && valMatch) {
        const columns = colMatch[1].split(',').map(c => c.trim());
        const vals = this.parseValues(valMatch[1]);
        
        const row = {};
        columns.forEach((col, i) => {
          row[col] = vals[i];
        });
        
        // Auto-incremento para ID
        if (!row.id && this.db.data[tableName].length > 0) {
          const maxId = Math.max(...this.db.data[tableName].map(r => r.id || 0));
          row.id = maxId + 1;
        } else if (!row.id) {
          row.id = 1;
        }
        
        // Adiciona timestamps padrão se não tiver
        if (!row.criado_em && columns.includes('criado_em')) {
          row.criado_em = new Date().toISOString();
        }
        
        this.db.data[tableName].push(row);
        this.db.save();
        return { lastInsertRowid: row.id, changes: 1 };
      }
      return { lastInsertRowid: 0, changes: 0 };
    }
    
    // UPDATE tabela SET col1=?, col2=? WHERE condicao
    if (query.toUpperCase().startsWith('UPDATE')) {
      const tableName = this.getTableName('update');
      const setMatch = query.match(/SET\s+(.+?)\s+WHERE/i);
      const whereMatch = query.match(/WHERE\s+(.+)$/i);
      
      if (setMatch) {
        const setClauses = setMatch[1].split(',').map(c => c.trim());
        const updates = {};
        
        setClauses.forEach(clause => {
          const [col, val] = clause.split('=').map(s => s.trim());
          updates[col] = this.parseValue(val);
        });
        
        let changes = 0;
        
        if (whereMatch) {
          const condition = this.parseCondition(whereMatch[1]);
          this.db.data[tableName] = this.db.data[tableName].map(row => {
            if (this.evaluateCondition(row, condition)) {
              changes++;
              return { ...row, ...updates };
            }
            return row;
          });
        } else {
          this.db.data[tableName] = this.db.data[tableName].map(row => ({ ...row, ...updates }));
          changes = this.db.data[tableName].length;
        }
        
        this.db.save();
        return { changes };
      }
      return { changes: 0 };
    }
    
    // DELETE FROM tabela WHERE condicao
    if (query.toUpperCase().startsWith('DELETE FROM')) {
      const tableName = this.getTableName('delete');
      const whereMatch = query.match(/WHERE\s+(.+)$/i);
      
      let changes = 0;
      
      if (whereMatch) {
        const condition = this.parseCondition(whereMatch[1]);
        const before = this.db.data[tableName].length;
        this.db.data[tableName] = this.db.data[tableName].filter(row => !this.evaluateCondition(row, condition));
        changes = before - this.db.data[tableName].length;
      } else {
        changes = this.db.data[tableName].length;
        this.db.data[tableName] = [];
      }
      
      this.db.save();
      return { changes };
    }
    
    return { changes: 0 };
  }
  
  // Busca um único registro
  get(...values) {
    const query = this.interpolate(values);
    
    if (!query.toUpperCase().startsWith('SELECT')) return undefined;
    
    const tableName = this.getTableName('select');
    const whereMatch = query.match(/WHERE\s+(.+)$/i);
    
    let results = this.db.data[tableName] || [];
    
    if (whereMatch) {
      const condition = this.parseCondition(whereMatch[1]);
      results = results.filter(row => this.evaluateCondition(row, condition));
    }
    
    // ORDER BY
    const orderMatch = query.match(/ORDER BY\s+(\w+)\s*(ASC|DESC)?/i);
    if (orderMatch) {
      const orderCol = orderMatch[1];
      const orderDir = (orderMatch[2] || 'ASC').toUpperCase();
      results.sort((a, b) => {
        if (a[orderCol] < b[orderCol]) return orderDir === 'ASC' ? -1 : 1;
        if (a[orderCol] > b[orderCol]) return orderDir === 'ASC' ? 1 : -1;
        return 0;
      });
    }
    
    // LIMIT
    const limitMatch = query.match(/LIMIT\s+(\d+)/i);
    if (limitMatch) {
      results = results.slice(0, parseInt(limitMatch[1]));
    }
    
    // Trata COUNT(*) - retorna { total: 0 } se não houver registros
    const countMatch = query.match(/COUNT\(\*\)\s+AS\s+(\w+)/i) || query.match(/COUNT\((\w+|\*)\)\s+AS\s+(\w+)/i);
    if (countMatch && results.length === 0) {
      const alias = countMatch[2] || countMatch[1] || 'total';
      const result = {};
      result[alias] = 0;
      return result;
    }
    
    // Trata MAX/MIN/SUM
    const aggMatch = query.match(/(MAX|MIN|SUM|AVG)\((\w+|\*)\)\s+AS\s+(\w+)/i);
    if (aggMatch && results.length === 0) {
      const alias = aggMatch[3];
      const result = {};
      result[alias] = aggMatch[1].toUpperCase() === 'COUNT' ? 0 : null;
      return result;
    }
    
    return results[0];
  }
  
  // Busca todos os registros
  all(...values) {
    const query = this.interpolate(values);
    
    if (!query.toUpperCase().startsWith('SELECT')) return [];
    
    const tableName = this.getTableName('select');
    const whereMatch = query.match(/WHERE\s+(.+?)(ORDER|LIMIT|$)/i);
    
    let results = [...(this.db.data[tableName] || [])];
    
    if (whereMatch && whereMatch[1].trim()) {
      const condition = this.parseCondition(whereMatch[1].trim());
      results = results.filter(row => this.evaluateCondition(row, condition));
    }
    
    // ORDER BY
    const orderMatch = query.match(/ORDER BY\s+(\w+)\s*(ASC|DESC)?/i);
    if (orderMatch) {
      const orderCol = orderMatch[1];
      const orderDir = (orderMatch[2] || 'ASC').toUpperCase();
      results.sort((a, b) => {
        if (a[orderCol] < b[orderCol]) return orderDir === 'ASC' ? -1 : 1;
        if (a[orderCol] > b[orderCol]) return orderDir === 'ASC' ? 1 : -1;
        return 0;
      });
    }
    
    // LIMIT
    const limitMatch = query.match(/LIMIT\s+(\d+)/i);
    if (limitMatch) {
      results = results.slice(0, parseInt(limitMatch[1]));
    }
    
    return results;
  }
  
  // Parseia valores de VALUES
  parseValues(str) {
    const result = [];
    let current = '';
    let inString = false;
    let stringChar = '';
    
    for (let i = 0; i < str.length; i++) {
      const char = str[i];
      
      if ((char === "'" || char === '"') && str[i-1] !== '\\') {
        if (!inString) {
          inString = true;
          stringChar = char;
        } else if (char === stringChar) {
          inString = false;
        } else {
          current += char;
        }
      } else if (char === ',' && !inString) {
        result.push(this.parseValue(current.trim()));
        current = '';
      } else {
        current += char;
      }
    }
    
    if (current.trim()) {
      result.push(this.parseValue(current.trim()));
    }
    
    return result;
  }
  
  parseValue(val) {
    if (val === 'NULL' || val === 'null') return null;
    if (val.startsWith("'") && val.endsWith("'")) return val.slice(1, -1).replace(/''/g, "'");
    if (val.startsWith('"') && val.endsWith('"')) return val.slice(1, -1);
    if (!isNaN(val) && val !== '') return parseFloat(val);
    if (val === 'CURRENT_TIMESTAMP') return new Date().toISOString();
    return val;
  }
  
  // Parseia condição WHERE
  parseCondition(str) {
    // Suporta condições simples: coluna = valor, coluna > valor, coluna < valor, coluna != valor, coluna >= valor, coluna <= valor
    const ops = ['>=', '<=', '!=', '=', '>', '<'];
    
    for (const op of ops) {
      const idx = str.indexOf(op);
      if (idx >= 0) {
        const col = str.slice(0, idx).trim();
        const val = str.slice(idx + op.length).trim();
        return { col, op, val: this.parseValue(val) };
      }
    }
    
    return null;
  }
  
  // Avalia uma condição em uma linha
  evaluateCondition(row, condition) {
    if (!condition) return true;
    
    const { col, op, val } = condition;
    const rowVal = row[col];
    
    switch (op) {
      case '=': return rowVal == val;
      case '!=': return rowVal != val;
      case '>': return rowVal > val;
      case '<': return rowVal < val;
      case '>=': return rowVal >= val;
      case '<=': return rowVal <= val;
      default: return true;
    }
  }
}

module.exports = JsonDatabase;
