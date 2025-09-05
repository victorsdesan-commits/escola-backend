const puppeteer = require('puppeteer');
const handlebars = require('handlebars');
const fs = require('fs').promises;
const path = require('path');

/**
 * Gera um PDF a partir de um template HTML usando Puppeteer
 * @param {string} templateName - Nome do template (sem extensão)
 * @param {object} data - Dados para preencher o template
 * @param {object} options - Opções para geração do PDF
 * @returns {Buffer} - Buffer do PDF gerado
 */
async function generatePDF(templateName, data, options = {}) {
    let browser;
    
    try {
        // Configurações padrão do PDF
        const defaultOptions = {
            format: 'A4',
            printBackground: true,
            margin: {
                top: '1cm',
                right: '1cm',
                bottom: '1cm',
                left: '1cm'
            },
            ...options
        };
        
        // Caminho do template
        const templatePath = path.join(__dirname, '..', 'templates', `${templateName}.hbs`);
        
        // Lê o template
        const templateContent = await fs.readFile(templatePath, 'utf8');
        
        // Compila o template com Handlebars
        const template = handlebars.compile(templateContent);
        const html = template(data);
        
        // Inicia o navegador
        browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-accelerated-2d-canvas',
                '--no-first-run',
                '--no-zygote',
                '--disable-gpu'
            ]
        });
        
        // Cria uma nova página
        const page = await browser.newPage();
        
        // Define o conteúdo HTML
        await page.setContent(html, {
            waitUntil: 'networkidle0'
        });
        
        // Gera o PDF
        const pdfBuffer = await page.pdf(defaultOptions);
        
        return pdfBuffer;
        
    } catch (error) {
        console.error('Erro ao gerar PDF:', error);
        throw new Error(`Falha na geração do PDF: ${error.message}`);
    } finally {
        if (browser) {
            await browser.close();
        }
    }
}

/**
 * Gera uma declaração de escolaridade
 * @param {object} studentData - Dados do aluno
 * @param {object} schoolData - Dados da escola
 * @param {object} additionalData - Dados adicionais
 * @returns {Buffer} - Buffer do PDF gerado
 */
async function generateSchoolDeclaration(studentData, schoolData, additionalData = {}) {
    // Formata a data de nascimento
    const formatDate = (date) => {
        if (!date) return '';
        const d = new Date(date);
        return d.toLocaleDateString('pt-BR');
    };
    
    // Formata a data atual
    const now = new Date();
    const currentDate = now.toLocaleDateString('pt-BR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
    
    const generationDateTime = now.toLocaleString('pt-BR');
    
    // Dados para o template
    const templateData = {
        // Dados da escola
        schoolName: schoolData.name || 'ESCOLA MUNICIPAL',
        schoolAddress: schoolData.address || 'Endereço da Escola',
        schoolCity: schoolData.city || 'Cidade',
        schoolState: schoolData.state || 'Estado',
        schoolZipCode: schoolData.zipCode || '00000-000',
        schoolPhone: schoolData.phone || '(00) 0000-0000',
        schoolEmail: schoolData.email || 'escola@email.com',
        schoolCnpj: schoolData.cnpj || '',
        
        // Dados do aluno
        studentName: studentData.name || '',
        studentCpf: studentData.cpf || '',
        studentRg: studentData.rg || '',
        studentBirthDate: formatDate(studentData.birthDate),
        studentFatherName: studentData.fatherName || '',
        studentMotherName: studentData.motherName || '',
        
        // Dados acadêmicos
        gradeLevel: additionalData.gradeLevel || 'Ensino Fundamental',
        className: additionalData.className || '',
        shift: additionalData.shift || 'Matutino',
        schoolYear: additionalData.schoolYear || new Date().getFullYear(),
        
        // Dados da declaração
        purpose: additionalData.purpose || 'comprovação de escolaridade',
        additionalInfo: additionalData.additionalInfo || '',
        
        // Dados do diretor/responsável
        directorName: schoolData.directorName || 'Nome do Diretor',
        directorTitle: schoolData.directorTitle || 'Diretor(a)',
        
        // Datas
        city: schoolData.city || 'Cidade',
        issueDate: currentDate,
        generationDate: generationDateTime
    };
    
    return await generatePDF('declaracao-escolaridade', templateData);
}

module.exports = {
    generatePDF,
    generateSchoolDeclaration
};