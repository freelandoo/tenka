export default function Opcoes({ legenda, itens, ativo, escolher }: {
  legenda: string;
  itens: string[];
  ativo: number;
  escolher: (i: number) => void;
}) {
  return (
    <fieldset className="nv-opcoes">
      <legend>{legenda}</legend>
      <div>
        {itens.map((nome, i) => (
          <label key={nome}>
            <input type="radio" name={legenda} checked={ativo === i} onChange={() => escolher(i)} />
            <span>{nome}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
